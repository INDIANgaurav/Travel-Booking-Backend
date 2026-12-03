import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth.middleware';
import AdminBank from './adminBank.model';
import PaymentRecord from './paymentRecord.model';
import User from '../users/user.model';
import Transaction from './wallet.model';

// --- Banks ---

export const addBank = async (req: AuthRequest, res: Response) => {
  try {
    const bank = new AdminBank({ ...req.body, createdBy: req.user._id });
    await bank.save();
    res.status(201).json(bank);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getBanks = async (req: AuthRequest, res: Response) => {
  try {
    const banks = await AdminBank.find({ isActive: true }).populate('createdBy', 'firstName lastName name');
    res.json(banks);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteBank = async (req: AuthRequest, res: Response) => {
  try {
    const bank = await AdminBank.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
    if (!bank) return res.status(404).json({ message: 'Bank not found' });
    res.json({ message: 'Bank deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- Payments ---

export const raisePayment = async (req: AuthRequest, res: Response) => {
  try {
    const { agency, depositAmount, type } = req.body;
    
    // Validation for OUTGOING payments
    if (type === 'OUTGOING') {
      const user = await User.findById(agency);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }
      if (user.walletBalance < depositAmount) {
        return res.status(400).json({ message: `Insufficient wallet balance. User has only ₹${user.walletBalance}` });
      }
    }

    const payment = new PaymentRecord({
      ...req.body,
      raisedBy: req.user._id,
      status: 'PENDING'
    });
    await payment.save();
    res.status(201).json(payment);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getPayments = async (req: AuthRequest, res: Response) => {
  try {
    const { type, status } = req.query;
    const query: any = {};
    if (type) query.type = type;
    if (status) query.status = status;

    const payments = await PaymentRecord.find(query)
      .populate('agency', 'firstName lastName name companyName')
      .populate('adminBank', 'bankName accountNo')
      .populate('raisedBy', 'firstName lastName name')
      .sort({ createdAt: -1 });
      
    res.json(payments);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const updatePaymentStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (status !== 'APPROVED' && status !== 'REJECTED') {
      return res.status(400).json({ message: 'Invalid payment status' });
    }

    const payment = await PaymentRecord.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      { $set: { status, processedBy: req.user._id } },
      { new: true }
    );
    if (!payment) {
      const existing = await PaymentRecord.findById(id).lean();
      if (!existing) return res.status(404).json({ message: 'Payment not found' });
      return res.status(400).json({ message: 'Payment is already processed' });
    }

    if (status === 'APPROVED') {
      if (payment.type === 'INCOMING') {
        const user = await User.findByIdAndUpdate(
          payment.agency,
          { $inc: { walletBalance: payment.depositAmount } },
          { new: true }
        );
        if (user) {
          await Transaction.create({
            user: user._id,
            type: 'CREDIT',
            amount: payment.depositAmount,
            description: `Payment ${payment.transactionNo} approved`,
            paymentMethod: payment.paymentMode,
          });
        }
      } else if (payment.type === 'OUTGOING') {
        const user = await User.findOneAndUpdate(
          { _id: payment.agency, walletBalance: { $gte: payment.depositAmount } },
          { $inc: { walletBalance: -payment.depositAmount } },
          { new: true }
        );
        if (!user) {
          await PaymentRecord.findByIdAndUpdate(payment._id, {
            $set: { status: 'PENDING' },
            $unset: { processedBy: '' }
          });
          const existingUser = await User.findById(payment.agency).select('walletBalance').lean();
          return res.status(400).json({ message: `Cannot approve: Insufficient wallet balance. User only has ₹${existingUser?.walletBalance ?? 0}` });
        }
        await Transaction.create({
          user: user._id,
          type: 'DEBIT',
          amount: payment.depositAmount,
          description: `Payment ${payment.transactionNo} outgoing approved`,
          paymentMethod: payment.paymentMode,
        });
      }
    }

    res.json(payment);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};
