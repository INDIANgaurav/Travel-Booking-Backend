import { Request, Response } from 'express';
import Ticket from './ticket.model';
import User from '../users/user.model';
import { createAdminNotification } from '../notifications/notification.controller';
import { getIo } from '../../config/socket';

const emitTicketSocketEvent = async (
  event: 'ticket_created' | 'ticket_updated',
  ticketId: string
) => {
  try {
    const populated = await Ticket.findById(ticketId)
      .populate('user', 'name email roles')
      .populate('messages.sender', 'name roles');
    if (!populated) return null;

    const io = getIo();
    if (io) {
      io.to('admin_dashboard').emit(event, populated);
      const ownerId = (populated.user as any)?._id
        ? (populated.user as any)._id.toString()
        : populated.user?.toString();
      if (ownerId) {
        io.to(`user_${ownerId}`).emit(event, populated);
      }
    }
    return populated;
  } catch (err) {
    console.error(`Failed to emit ${event}:`, err);
    return null;
  }
};

export const createTicket = async (req: Request, res: Response): Promise<void> => {
  try {
    const { subject, description, priority } = req.body;
    
    // @ts-ignore
    const userId = req.user._id;

    if (!subject || !description) {
      res.status(400).json({ success: false, message: 'Subject and description are required' });
      return;
    }

    const ticket = await Ticket.create({
      user: userId,
      subject,
      description,
      priority: priority || 'Medium',
      status: 'Open',
    });

    const senderName = (req as any).user?.name || 'User';
    await createAdminNotification(
      'New Support Ticket',
      `${senderName} (${priority || 'Medium'}): ${subject}`,
      'SYSTEM',
      '/admin/helpdesk'
    );

    const populated = await emitTicketSocketEvent('ticket_created', ticket._id.toString());

    res.status(201).json({ success: true, data: populated || ticket });
  } catch (error: any) {
    console.error('Error in createTicket:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

export const getMyTickets = async (req: Request, res: Response): Promise<void> => {
  try {
    // @ts-ignore
    const userId = req.user._id;

    const tickets = await Ticket.find({ user: userId })
      .populate('messages.sender', 'name roles')
      .sort({ updatedAt: -1 });

    res.status(200).json({ success: true, count: tickets.length, data: tickets });
  } catch (error: any) {
    console.error('Error in getMyTickets:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

export const getAllTickets = async (req: Request, res: Response): Promise<void> => {
  try {
    const { status, role } = req.query;
    
    let query: any = {};
    if (status) query.status = status;

    // We populate the user to get their role
    let tickets = await Ticket.find(query)
      .populate('user', 'name email roles')
      .populate('messages.sender', 'name roles')
      .sort({ updatedAt: -1 });

    if (role) {
      tickets = tickets.filter(ticket => {
        const userRoles = (ticket.user as any)?.roles || [];
        return userRoles.includes(role);
      });
    }

    res.status(200).json({ success: true, count: tickets.length, data: tickets });
  } catch (error: any) {
    console.error('Error in getAllTickets:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

export const getTicketById = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    
    const ticket = await Ticket.findById(id)
      .populate('user', 'name email roles')
      .populate('messages.sender', 'name roles');

    if (!ticket) {
      res.status(404).json({ success: false, message: 'Ticket not found' });
      return;
    }

    // IDOR Authorization Protection
    const user = (req as any).user;
    const ticketUserId = (ticket.user as any)?._id ? (ticket.user as any)._id.toString() : ticket.user?.toString();
    const isOwner = ticketUserId === user?._id?.toString();
    const isAdmin = Array.isArray(user?.roles) && (user.roles.includes('SUPER_ADMIN') || user.roles.includes('SUB_ADMIN'));

    if (!isOwner && !isAdmin) {
      res.status(403).json({ success: false, message: 'Access denied: You are not authorized to view this ticket' });
      return;
    }

    res.status(200).json({ success: true, data: ticket });
  } catch (error: any) {
    console.error('Error in getTicketById:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

export const replyToTicket = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { message } = req.body;
    // @ts-ignore
    const user = req.user;
    const userId = user._id;

    if (!message) {
      res.status(400).json({ success: false, message: 'Message is required' });
      return;
    }

    const ticket = await Ticket.findById(id);

    if (!ticket) {
      res.status(404).json({ success: false, message: 'Ticket not found' });
      return;
    }

    // IDOR Authorization Protection
    const ticketUserId = ticket.user?.toString();
    const isOwner = ticketUserId === userId.toString();
    const isAdmin = Array.isArray(user?.roles) && (user.roles.includes('SUPER_ADMIN') || user.roles.includes('SUB_ADMIN'));

    if (!isOwner && !isAdmin) {
      res.status(403).json({ success: false, message: 'Access denied: You are not authorized to reply to this ticket' });
      return;
    }

    ticket.messages.push({
      sender: userId,
      message,
      timestamp: new Date()
    });

    // If admin replies to an Open ticket, we can set it to In Progress
    if (userId.toString() !== ticket.user.toString() && ticket.status === 'Open') {
      ticket.status = 'In Progress';
    }

    await ticket.save();

    if (!isAdmin) {
      const senderName = user?.name || 'User';
      await createAdminNotification(
        'Support Ticket Reply',
        `${senderName} replied on: ${ticket.subject}`,
        'SYSTEM',
        '/admin/helpdesk'
      );
    }

    const populated = await emitTicketSocketEvent('ticket_updated', ticket._id.toString());

    res.status(200).json({ success: true, data: populated || ticket });
  } catch (error: any) {
    console.error('Error in replyToTicket:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

export const updateTicketStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const user = (req as any).user;

    if (!status) {
      res.status(400).json({ success: false, message: 'Status is required' });
      return;
    }

    const ticket = await Ticket.findById(id);
    if (!ticket) {
      res.status(404).json({ success: false, message: 'Ticket not found' });
      return;
    }

    // IDOR Protection: Only ticket owner or admin can update status
    const ticketUserId = ticket.user?.toString();
    const isOwner = ticketUserId === user?._id?.toString();
    const isAdmin = Array.isArray(user?.roles) && (user.roles.includes('SUPER_ADMIN') || user.roles.includes('SUB_ADMIN'));

    if (!isOwner && !isAdmin) {
      res.status(403).json({ success: false, message: 'Access denied: You are not authorized to update this ticket' });
      return;
    }

    ticket.status = status;
    await ticket.save();

    const populated = await emitTicketSocketEvent('ticket_updated', ticket._id.toString());

    res.status(200).json({ success: true, data: populated || ticket });
  } catch (error: any) {
    console.error('Error in updateTicketStatus:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};
