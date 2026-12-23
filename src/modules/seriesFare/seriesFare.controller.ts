import { Request, Response } from 'express';
import SeriesFare from './seriesFare.model';
import SeatHold from './seatHold.model';
import { AuthRequest } from '../../middleware/auth.middleware';
import { clearFlightSearchCache } from '../searches/search.controller';
import { clearB2BFlightSearchCache } from '../b2bApi/b2bApi.controller';
import { notifyB2BPartnersOfFlightChange } from '../b2bApi/b2bPartnerNotifier';
import { formatAirlineName } from '../../utils/airline.utils';
import { escapeRegex } from '../../utils/regex.utils';
import * as XLSX from 'xlsx';

export const createSeriesFare = async (req: AuthRequest, res: Response) => {
  try {
    const {
      airline,
      airlinePnr,
      bookingType,
      origin,
      destination,
      flightNo,
      departureTime,
      arrivalTime,
      departureTerminal,
      arrivalTerminal,
      travelDate,
      adtFare,
      chdFare,
      infFare,
      totalSeats,
      availableSeats,
      realtimeBook,
      status,
      segments,
      isTestFlight,
    } = req.body;

    // Generate a unique ID using timestamp and random number to avoid duplicate key errors
    const sfId = `SF${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 100)}`;
    const isTest = isTestFlight === true || isTestFlight === 'true';

    // Fare & Seat Integrity Validation
    const parsedAdtFare = Number(adtFare);
    const parsedTotalSeats = Number(totalSeats);
    const parsedAvailSeats = Number(availableSeats ?? totalSeats);

    if (isNaN(parsedAdtFare) || parsedAdtFare <= 0) {
      return res.status(400).json({ success: false, message: 'Adult fare must be a positive number greater than 0.' });
    }
    if (chdFare !== undefined && Number(chdFare) < 0) {
      return res.status(400).json({ success: false, message: 'Child fare cannot be negative.' });
    }
    if (infFare !== undefined && Number(infFare) < 0) {
      return res.status(400).json({ success: false, message: 'Infant fare cannot be negative.' });
    }
    if (isNaN(parsedTotalSeats) || parsedTotalSeats <= 0) {
      return res.status(400).json({ success: false, message: 'Total seats must be at least 1.' });
    }
    if (parsedAvailSeats < 0) {
      return res.status(400).json({ success: false, message: 'Available seats cannot be negative.' });
    }

    // Connecting Route Continuity & Layover Validation
    if (segments && Array.isArray(segments) && segments.length > 1) {
      for (let i = 1; i < segments.length; i++) {
        const prev = segments[i - 1];
        const curr = segments[i];
        if (prev.destination && curr.origin && prev.destination.toUpperCase() !== curr.origin.toUpperCase()) {
          return res.status(400).json({
            success: false,
            message: `Route continuity mismatch: Leg ${i + 1} Origin (${curr.origin}) must match Leg ${i} Destination (${prev.destination}).`
          });
        }
        if (prev.arrivalTime && curr.departureTime && !curr.dayChange) {
          const [prevArrH, prevArrM] = prev.arrivalTime.split(':').map(Number);
          const [currDepH, currDepM] = curr.departureTime.split(':').map(Number);
          if (!isNaN(prevArrH) && !isNaN(currDepH)) {
            const prevArrTotal = prevArrH * 60 + prevArrM;
            const currDepTotal = currDepH * 60 + currDepM;
            if (currDepTotal < prevArrTotal) {
              return res.status(400).json({
                success: false,
                message: `Invalid layover timing: Leg ${i + 1} departure (${curr.departureTime}) is before Leg ${i} arrival (${prev.arrivalTime}). Adjust flight times or set Day Change (+1).`
              });
            }
          }
        }
      }
    }

    const seriesFare = await SeriesFare.create({
      supplierId: req.user?._id,
      supplierName: req.user?.companyName || req.user?.name || 'PJ HOLIDAY BOOKERS',
      sfId,
      airline: formatAirlineName(airline),
      airlinePnr: (airlinePnr || '').toUpperCase(),
      bookingType: bookingType || 'ONE_WAY',
      origin: (origin || '').toUpperCase(),
      destination: (destination || '').toUpperCase(),
      flightNo: (flightNo || '').toUpperCase(),
      departureTime,
      arrivalTime,
      departureTerminal: departureTerminal || '',
      arrivalTerminal: arrivalTerminal || '',
      travelDate: new Date(travelDate),
      adtFare: Number(adtFare),
      chdFare: Number(chdFare || 0),
      infFare: Number(infFare || 0),
      totalSeats: Number(totalSeats || (isTest ? 999 : 10)),
      availableSeats: Number(availableSeats !== undefined && availableSeats !== '' ? availableSeats : (totalSeats || (isTest ? 999 : 10))),
      realtimeBook: realtimeBook !== undefined ? realtimeBook : true,
      status: status || 'Active',
      segments: segments || [],
      isTestFlight: isTest,
    });

    clearFlightSearchCache();
    res.status(201).json(seriesFare);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getSeriesFares = async (req: AuthRequest, res: Response) => {
  try {
    const { 
      origin, 
      destination, 
      date, 
      startDate, 
      fromDate, 
      endDate, 
      toDate, 
      airline, 
      status, 
      isTestFlight, 
      isExpired,
      page, 
      limit, 
      search, 
      supplierName, 
      bookingType 
    } = req.query;
    const filter: any = { isArchived: { $ne: true } };
    const andConditions: any[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Strict Data Isolation: ID-based linking
    if (req.user?.roles?.includes('SUPPLIER_AGENT') || req.user?.roles?.includes('SUPPLIER_STAFF')) {
      filter.supplierId = req.user.roles.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }

    if (origin) filter.origin = (origin as string).toUpperCase();
    if (destination) filter.destination = (destination as string).toUpperCase();
    if (airline) filter.airline = new RegExp(escapeRegex(airline as string), 'i');
    if (supplierName && supplierName !== 'All') filter.supplierName = new RegExp(escapeRegex(supplierName as string), 'i');
    if (bookingType && bookingType !== 'All') filter.bookingType = bookingType;

    // Date Range Support (startDate / fromDate to endDate / toDate) or Single Date
    const rangeStart = (startDate || fromDate) as string;
    const rangeEnd = (endDate || toDate) as string;

    if (rangeStart || rangeEnd) {
      filter.travelDate = filter.travelDate || {};
      if (rangeStart) {
        const s = new Date(rangeStart);
        s.setHours(0, 0, 0, 0);
        filter.travelDate.$gte = s;
      }
      if (rangeEnd) {
        const e = new Date(rangeEnd);
        e.setHours(23, 59, 59, 999);
        filter.travelDate.$lte = e;
      }
    } else if (date) {
      const searchDate = new Date(date as string);
      const startOfDay = new Date(new Date(searchDate).setHours(0, 0, 0, 0));
      const endOfDay = new Date(new Date(searchDate).setHours(23, 59, 59, 999));
      filter.travelDate = { $gte: startOfDay, $lte: endOfDay };
    }

    // Status & Expiry Handling
    const isExpiredRequested = isExpired === 'true' || isTestFlight === 'EXPIRED' || (typeof status === 'string' && status.toLowerCase() === 'expired');

    if (isExpiredRequested) {
      andConditions.push({
        $or: [
          { status: new RegExp('^Expired$', 'i') },
          { travelDate: { $lt: today } }
        ]
      });
    } else if (status && status !== 'All') {
      const st = (status as string).toLowerCase();
      if (st === 'active') {
        filter.status = new RegExp('^Active$', 'i');
        // Exclude past expired inventory from Active when no past range is queried
        if (!filter.travelDate?.$lte && !filter.travelDate?.$gte) {
          filter.travelDate = { $gte: today };
        }
      } else {
        filter.status = new RegExp(`^${status}$`, 'i');
      }
    }

    // Mode / Environment (Live vs Test)
    if (isTestFlight !== undefined && isTestFlight !== '' && isTestFlight !== 'All') {
      if (isTestFlight === 'true') {
        filter.isTestFlight = true;
      } else if (isTestFlight === 'false') {
        filter.isTestFlight = { $ne: true };
      }
    }

    // Search query
    if (search) {
      const searchRegex = new RegExp(search as string, 'i');
      andConditions.push({
        $or: [
          { sfId: searchRegex },
          { airlinePnr: searchRegex },
          { flightNo: searchRegex },
          { origin: searchRegex },
          { destination: searchRegex }
        ]
      });
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    if (page && limit) {
      const pageNum = parseInt(page as string) || 1;
      const limitNum = parseInt(limit as string) || 15;
      const skip = (pageNum - 1) * limitNum;
      const total = await SeriesFare.countDocuments(filter);
      const fares = await SeriesFare.find(filter).sort({ travelDate: 1, adtFare: 1 }).skip(skip).limit(limitNum).lean();
      return res.json({
        success: true,
        data: fares,
        total,
        totalPages: Math.ceil(total / limitNum),
        currentPage: pageNum,
        limit: limitNum
      });
    }

    const fares = await SeriesFare.find(filter).sort({ travelDate: 1, adtFare: 1 }).lean();
    res.json(fares);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const updateSeriesFare = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const updateData = req.body;

    if (updateData.adtFare !== undefined && (isNaN(Number(updateData.adtFare)) || Number(updateData.adtFare) <= 0)) {
      return res.status(400).json({ success: false, message: 'Adult fare must be a positive number greater than 0.' });
    }
    if (updateData.chdFare !== undefined && Number(updateData.chdFare) < 0) {
      return res.status(400).json({ success: false, message: 'Child fare cannot be negative.' });
    }
    if (updateData.infFare !== undefined && Number(updateData.infFare) < 0) {
      return res.status(400).json({ success: false, message: 'Infant fare cannot be negative.' });
    }
    if (updateData.totalSeats !== undefined && (isNaN(Number(updateData.totalSeats)) || Number(updateData.totalSeats) <= 0)) {
      return res.status(400).json({ success: false, message: 'Total seats must be at least 1.' });
    }
    if (updateData.availableSeats !== undefined && Number(updateData.availableSeats) < 0) {
      return res.status(400).json({ success: false, message: 'Available seats cannot be negative.' });
    }
    if (updateData.segments && Array.isArray(updateData.segments) && updateData.segments.length > 1) {
      for (let i = 1; i < updateData.segments.length; i++) {
        const prev = updateData.segments[i - 1];
        const curr = updateData.segments[i];
        if (prev.destination && curr.origin && prev.destination.toUpperCase() !== curr.origin.toUpperCase()) {
          return res.status(400).json({
            success: false,
            message: `Route continuity mismatch: Leg ${i + 1} Origin (${curr.origin}) must match Leg ${i} Destination (${prev.destination}).`
          });
        }
        if (prev.arrivalTime && curr.departureTime && !curr.dayChange) {
          const [prevArrH, prevArrM] = prev.arrivalTime.split(':').map(Number);
          const [currDepH, currDepM] = curr.departureTime.split(':').map(Number);
          if (!isNaN(prevArrH) && !isNaN(currDepH)) {
            const prevArrTotal = prevArrH * 60 + prevArrM;
            const currDepTotal = currDepH * 60 + currDepM;
            if (currDepTotal < prevArrTotal) {
              return res.status(400).json({
                success: false,
                message: `Invalid layover timing: Leg ${i + 1} departure (${curr.departureTime}) is before Leg ${i} arrival (${prev.arrivalTime}). Adjust flight times or set Day Change (+1).`
              });
            }
          }
        }
      }
    }

    const existingFare = await SeriesFare.findById(id).lean();
    const seriesFare = await SeriesFare.findByIdAndUpdate(id, updateData, { new: true });
    if (!seriesFare) {
      return res.status(404).json({ message: 'Series fare record not found' });
    }

    clearFlightSearchCache();
    clearB2BFlightSearchCache();

    if (existingFare) {
      const oldDate = existingFare.travelDate ? new Date(existingFare.travelDate).toISOString().split('T')[0] : '';
      const newDate = seriesFare.travelDate ? new Date(seriesFare.travelDate).toISOString().split('T')[0] : '';
      const newStatusStr = String(seriesFare.status || '');
      const isCancelled =
        existingFare.status !== seriesFare.status &&
        (newStatusStr === 'Cancelled' || newStatusStr === 'Inactive');
      const isRescheduled =
        oldDate !== newDate ||
        existingFare.departureTime !== seriesFare.departureTime ||
        existingFare.arrivalTime !== seriesFare.arrivalTime ||
        existingFare.flightNo !== seriesFare.flightNo;

      if (isCancelled || isRescheduled) {
        notifyB2BPartnersOfFlightChange({
          seriesFareId: seriesFare._id,
          sfId: seriesFare.sfId,
          origin: seriesFare.origin,
          destination: seriesFare.destination,
          airline: seriesFare.airline,
          eventType: isCancelled ? 'FLIGHT_CANCELLED' : 'FLIGHT_RESCHEDULED',
          oldSchedule: {
            travelDate: oldDate,
            departureTime: existingFare.departureTime,
            arrivalTime: existingFare.arrivalTime,
            flightNo: existingFare.flightNo,
            status: existingFare.status,
          },
          newSchedule: {
            travelDate: newDate,
            departureTime: seriesFare.departureTime,
            arrivalTime: seriesFare.arrivalTime,
            flightNo: seriesFare.flightNo,
            status: seriesFare.status,
          },
        }).catch(() => {});
      }
    }

    res.json(seriesFare);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteSeriesFare = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const existingFare = await SeriesFare.findByIdAndDelete(id).lean();
    clearFlightSearchCache();
    clearB2BFlightSearchCache();

    if (existingFare) {
      const oldDate = existingFare.travelDate ? new Date(existingFare.travelDate).toISOString().split('T')[0] : '';
      notifyB2BPartnersOfFlightChange({
        seriesFareId: existingFare._id,
        sfId: existingFare.sfId,
        origin: existingFare.origin,
        destination: existingFare.destination,
        airline: existingFare.airline,
        eventType: 'FLIGHT_CANCELLED',
        oldSchedule: {
          travelDate: oldDate,
          departureTime: existingFare.departureTime,
          arrivalTime: existingFare.arrivalTime,
          flightNo: existingFare.flightNo,
          status: existingFare.status,
        },
        newSchedule: {
          travelDate: oldDate,
          departureTime: existingFare.departureTime,
          arrivalTime: existingFare.arrivalTime,
          flightNo: existingFare.flightNo,
          status: 'Deleted',
        },
      }).catch(() => {});
    }

    res.json({ message: 'Series fare deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getSupplierSummary = async (req: AuthRequest, res: Response) => {
  try {
    let supplierId = req.user?.role === 'SUPPLIER_STAFF' ? req.user?.supplierOwnerId : req.user?._id;
    
    // If admin, they can pass specific supplierId from query
    if (req.user?.role === 'SUPER_ADMIN' || req.user?.role === 'SUB_ADMIN') {
        if (req.query.supplierId && req.query.supplierId !== 'ALL' && req.query.supplierId !== '') {
            supplierId = req.query.supplierId;
        }
    }

    const { timeFilter } = req.query;
    let dateFilter: any = {};
    if (timeFilter) {
      const now = new Date();
      if (timeFilter === 'Day') {
        const start = new Date(now.setHours(0, 0, 0, 0));
        const end = new Date(now.setHours(23, 59, 59, 999));
        dateFilter = { $gte: start, $lte: end };
      } else if (timeFilter === 'Week') {
        const start = new Date(now);
        start.setDate(now.getDate() - now.getDay() + 1);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (timeFilter === 'Month') {
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (timeFilter === 'Quarter') {
        const quarter = Math.floor(now.getMonth() / 3);
        const start = new Date(now.getFullYear(), quarter * 3, 1);
        const end = new Date(now.getFullYear(), (quarter + 1) * 3, 0, 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (timeFilter === 'Year') {
        const start = new Date(now.getFullYear(), 0, 1);
        const end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (timeFilter === 'Custom') {
        const { fromDate, toDate } = req.query;
        if (fromDate && toDate) {
          const start = new Date(fromDate as string);
          start.setHours(0, 0, 0, 0);
          const end = new Date(toDate as string);
          end.setHours(23, 59, 59, 999);
          dateFilter = { $gte: start, $lte: end };
        }
      }
    }

    const faresQuery: any = { status: 'Active' };
    if (supplierId && supplierId !== 'ALL') faresQuery.supplierId = supplierId;
    // We could filter active fares count by creation date, but usually "Active Fares" means currently active regardless of creation date.
    // Keeping faresCount as overall active fares for this supplier.
    const faresCount = await SeriesFare.countDocuments(faresQuery);
    
    const supplierFares = await SeriesFare.find({ supplierId }).select('_id').lean();
    if (!supplierFares.length) {
      return res.json({
        activeFaresCount: 0,
        bookingCount: 0,
        bookingValue: 0,
        cancellationCount: 0,
        cancellationValue: 0
      });
    }

    const Booking = require('../bookings/booking.model').default;
    const mongoose = require('mongoose');

    const matchStage: any = { type: 'FLIGHT' };
    if (Object.keys(dateFilter).length > 0) {
      matchStage.createdAt = dateFilter;
    }

    const aggResult = await Booking.aggregate([
      { $match: matchStage },
      { 
         $addFields: {
           cleanFlightKeys: {
             $map: {
               input: { $ifNull: ['$details.flight_keys', []] },
               as: 'fk',
               in: {
                 $convert: {
                   input: { $replaceAll: { input: '$$fk', find: 'SF_', replacement: '' } },
                   to: 'objectId',
                   onError: null,
                   onNull: null
                 }
               }
             }
           }
         }
      },
      {
        $lookup: {
          from: 'seriesfares',
          localField: 'cleanFlightKeys',
          foreignField: '_id',
          as: 'seriesFares'
        }
      },
      {
        $match: (supplierId && supplierId !== 'ALL') ? {
          'seriesFares.supplierId': new mongoose.Types.ObjectId(supplierId)
        } : { 'seriesFares.0': { $exists: true } }
      },
      {
        $group: {
          _id: null,
          bookingCount: { 
            $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, 1, 0] } 
          },
          bookingValue: { 
            $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, { $ifNull: ['$totalAmount', 0] }, 0] } 
          },
          cancellationCount: { 
            $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } 
          },
          cancellationValue: { 
            $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, { $ifNull: ['$totalAmount', 0] }, 0] } 
          }
        }
      }
    ]);

    const stats = aggResult[0] || {
      bookingCount: 0,
      bookingValue: 0,
      cancellationCount: 0,
      cancellationValue: 0
    };

    res.json({
      activeFaresCount: faresCount,
      ...stats
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getSupplierBookingHistory = async (req: AuthRequest, res: Response) => {
  try {
    const mongoose = require('mongoose');
    const supplierId = req.user?.role === 'SUPPLIER_STAFF' ? req.user.supplierOwnerId : req.user?._id;
    const { refNo, pnr, airline, status, dateType, fromDate, toDate } = req.query;

    const Booking = require('../bookings/booking.model').default;
    
    const bookingFilter: any = { type: 'FLIGHT' };

    // Apply filters
    if (refNo) bookingFilter.bookingId = new RegExp(refNo as string, 'i');
    if (pnr) bookingFilter['details.pnr'] = new RegExp(pnr as string, 'i');
    if (airline && airline !== 'Select Airline') bookingFilter['details.airline'] = new RegExp(airline as string, 'i');
    if (status && status !== 'Select Status') bookingFilter.status = (status as string).toUpperCase();

    // Date filtering
    if (fromDate && toDate) {
      const from = new Date(fromDate as string);
      from.setHours(0, 0, 0, 0);
      const to = new Date(toDate as string);
      to.setHours(23, 59, 59, 999);

      if (dateType === 'travel') {
        bookingFilter.date = { $gte: from.toISOString(), $lte: to.toISOString() };
      } else {
        bookingFilter.createdAt = { $gte: from, $lte: to };
      }
    }

    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const matchPipeline = [
      { $match: bookingFilter },
      { 
         $addFields: {
           cleanFlightKeys: {
             $map: {
               input: { $ifNull: ['$details.flight_keys', []] },
               as: 'fk',
               in: {
                 $convert: {
                   input: { $replaceAll: { input: '$$fk', find: 'SF_', replacement: '' } },
                   to: 'objectId',
                   onError: null,
                   onNull: null
                 }
               }
             }
           }
         }
      },
      {
        $lookup: {
          from: 'seriesfares',
          localField: 'cleanFlightKeys',
          foreignField: '_id',
          as: 'seriesFares'
        }
      },
      {
        $match: {
          'seriesFares.supplierId': new mongoose.Types.ObjectId(supplierId)
        }
      }
    ];

    const countResult = await Booking.aggregate([...matchPipeline, { $count: 'total' }]);
    const totalRecords = countResult[0]?.total || 0;

    const bookings = await Booking.aggregate([
      ...matchPipeline,
      {
        $lookup: {
          from: 'users',
          localField: 'user',
          foreignField: '_id',
          as: 'user'
        }
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
         $addFields: {
            seriesFareInfo: { $arrayElemAt: ['$seriesFares', 0] }
         }
      },
      {
         $project: {
           cleanFlightKeys: 0,
           seriesFares: 0,
           'user.password': 0
         }
      },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit }
    ]);

    res.json({
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit),
      currentPage: page,
      limit,
      data: bookings
    });
  } catch (error: any) {
    console.error('Supplier booking history error:', error);
    res.status(500).json({ message: error.message });
  }
};

export const getSeriesFareQueue = async (req: AuthRequest, res: Response) => {
  try {
    const mongoose = require('mongoose');
    const supplierId = req.user?._id;
    const { refNo, pnr, status, fromDate, toDate } = req.query;

    const Booking = require('../bookings/booking.model').default;
    
    const queueFilter: any = { type: 'FLIGHT' };

    if (refNo) queueFilter.bookingId = new RegExp(refNo as string, 'i');
    if (pnr) queueFilter['details.pnr'] = new RegExp(pnr as string, 'i');
    if (status && status !== 'All') queueFilter.status = (status as string).toUpperCase();
    else queueFilter.status = { $in: ['PENDING', 'ACTIVE'] }; // Default to pending/active queue items

    if (fromDate && toDate) {
      const from = new Date(fromDate as string);
      from.setHours(0, 0, 0, 0);
      const to = new Date(toDate as string);
      to.setHours(23, 59, 59, 999);
      queueFilter.createdAt = { $gte: from, $lte: to };
    }

    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const matchPipeline = [
      { $match: queueFilter },
      { 
         $addFields: {
           cleanFlightKeys: {
             $map: {
               input: { $ifNull: ['$details.flight_keys', []] },
               as: 'fk',
               in: {
                 $convert: {
                   input: { $replaceAll: { input: '$$fk', find: 'SF_', replacement: '' } },
                   to: 'objectId',
                   onError: null,
                   onNull: null
                 }
               }
             }
           }
         }
      },
      {
        $lookup: {
          from: 'seriesfares',
          localField: 'cleanFlightKeys',
          foreignField: '_id',
          as: 'seriesFares'
        }
      },
      {
        $match: {
          'seriesFares.supplierId': new mongoose.Types.ObjectId(supplierId)
        }
      }
    ];

    const countResult = await Booking.aggregate([...matchPipeline, { $count: 'total' }]);
    const totalRecords = countResult[0]?.total || 0;

    const queueItems = await Booking.aggregate([
      ...matchPipeline,
      {
        $lookup: {
          from: 'users',
          localField: 'user',
          foreignField: '_id',
          as: 'user'
        }
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
         $addFields: {
            seriesFareInfo: { $arrayElemAt: ['$seriesFares', 0] }
         }
      },
      {
         $project: {
           cleanFlightKeys: 0,
           seriesFares: 0,
           'user.password': 0
         }
      },
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit }
    ]);

    res.json({
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit),
      currentPage: page,
      limit,
      data: queueItems
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const updateSeriesFareQueueStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { status, pnr } = req.body;
    const Booking = require('../bookings/booking.model').default;

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ message: 'Queue item not found' });
    }

    booking.status = status;
    if (pnr) {
      if (!booking.details) booking.details = {};
      booking.details.pnr = pnr;
    }

    await booking.save();
    res.json(booking);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkUploadSeriesFares = async (req: AuthRequest, res: Response) => {
  try {
    let rawRows: any[] = [];

    if (req.file?.buffer) {
      const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (firstSheetName) {
        const sheet = workbook.Sheets[firstSheetName];
        rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      }
    } else if (req.body?.fares) {
      rawRows = typeof req.body.fares === 'string' ? JSON.parse(req.body.fares) : req.body.fares;
    }

    if (!Array.isArray(rawRows) || !rawRows.length) {
      return res.status(400).json({ message: 'No fare rows found in uploaded file' });
    }

    const errors: string[] = [];
    const bulkOps: any[] = [];

    rawRows.forEach((row: any, idx: number) => {
      const getVal = (...keys: string[]) => {
        for (const k of keys) {
          if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
            return row[k];
          }
        }
        return undefined;
      };

      const airline = String(getVal('Airline', 'airline') || '').trim();
      const origin = String(getVal('Origin', 'origin') || '').trim().toUpperCase();
      const destination = String(getVal('Destination', 'destination') || '').trim().toUpperCase();
      const flightNo = String(getVal('Flight No', 'flightNo', 'flightNumber') || '').trim().toUpperCase();
      const departureTime = String(getVal('Departure Time', 'departureTime') || '').trim();
      const arrivalTime = String(getVal('Arrival Time', 'arrivalTime') || '').trim();
      const rawTravelDate = getVal('Travel Date', 'travelDate');
      const travelDate = rawTravelDate instanceof Date ? rawTravelDate : (rawTravelDate ? new Date(String(rawTravelDate)) : null);
      const adtFare = Number(getVal('Adult Fare', 'adtFare') || 0);
      const chdFare = Number(getVal('Child Fare', 'chdFare') || 0);
      const infFare = Number(getVal('Infant Fare', 'infFare') || 0);
      const agentCommission = Number(getVal('Agent Commission', 'agentCommission') || 0);
      const totalSeats = Number(getVal('Total Seats', 'totalSeats') || 0);
      const rawAvail = getVal('Available Seats', 'availableSeats');
      const availableSeats = rawAvail !== undefined ? Number(rawAvail) : totalSeats;

      if (!airline || !origin || !destination || !flightNo || !departureTime || !arrivalTime || !travelDate || isNaN(travelDate.getTime()) || adtFare <= 0 || totalSeats <= 0) {
        errors.push(`Row ${idx + 2}: Missing/invalid required fields (Airline, Origin, Destination, Flight No, Times, Travel Date, Adult Fare > 0, Total Seats > 0)`);
        return;
      }

      const rawSfId = getVal('SF ID', 'sfId');
      const sfId = rawSfId ? String(rawSfId).trim() : `SF${Date.now().toString().slice(-6)}${idx}${Math.floor(Math.random() * 100)}`;
      const rawRealtime = getVal('Realtime Book', 'realtimeBook');
      const realtimeBook = rawRealtime === undefined ? true : (rawRealtime === true || String(rawRealtime).toLowerCase() === 'true' || String(rawRealtime).toLowerCase() === 'yes');

      const updateDoc: any = {
        sfId,
        airline: formatAirlineName(airline),
        airlinePnr: String(getVal('PNR', 'Airline PNR', 'airlinePnr') || '').trim().toUpperCase(),
        bookingType: String(getVal('Booking Type', 'bookingType') || 'ONE_WAY').trim().toUpperCase(),
        origin,
        destination,
        flightNo,
        departureTime,
        arrivalTime,
        departureTerminal: String(getVal('Departure Terminal', 'departureTerminal') || '').trim(),
        arrivalTerminal: String(getVal('Arrival Terminal', 'arrivalTerminal') || '').trim(),
        travelDate,
        adtFare,
        chdFare: isNaN(chdFare) ? 0 : chdFare,
        infFare: isNaN(infFare) ? 0 : infFare,
        agentCommission: isNaN(agentCommission) ? 0 : agentCommission,
        totalSeats,
        availableSeats: isNaN(availableSeats) ? totalSeats : availableSeats,
        realtimeBook,
        status: String(getVal('Status', 'status') || 'Active').trim(),
        isArchived: false,
        isTestFlight: false,
      };

      if (req.user) {
        updateDoc.supplierId = req.user._id;
        updateDoc.supplierName = req.user.companyName || req.user.name || 'PJ HOLIDAY BOOKERS';
      }

      bulkOps.push({
        updateOne: {
          filter: { sfId },
          update: { $set: updateDoc },
          upsert: true
        }
      });
    });

    if (!bulkOps.length) {
      return res.status(400).json({ message: errors[0] || 'No valid fare rows found', errors });
    }

    const result = await SeriesFare.bulkWrite(bulkOps);
    clearFlightSearchCache();
    res.json({
      message: `Bulk upload processed (${result.upsertedCount} added, ${result.modifiedCount} updated${errors.length ? `, ${errors.length} skipped` : ''})`,
      insertedCount: result.upsertedCount,
      modifiedCount: result.modifiedCount,
      matchedCount: result.matchedCount,
      skippedCount: errors.length,
      errors
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getFDManifest = async (req: AuthRequest, res: Response) => {
  try {
    const id = req.params.id;
    const queryId = req.query.id as string;
    const fromDate = req.query.fromDate as string;
    const toDate = req.query.toDate as string;
    const airline = req.query.airline as string;
    
    const searchId = (id && id !== 'all') ? id : (queryId || '');

    let query: any = {};
    if (searchId) {
      query.$or = [{ sfId: searchId }, { airlinePnr: searchId }];
    } else {
      if (fromDate || toDate) {
        query.travelDate = {};
        if (fromDate) query.travelDate.$gte = new Date(fromDate);
        if (toDate) query.travelDate.$lte = new Date(toDate);
      }
      if (airline) {
        query.airline = airline;
      }
    }

    const seriesFares = await SeriesFare.find(query).lean();
    if (!seriesFares.length) return res.status(404).json({ message: 'No Fixed Departures found for given criteria' });

    const Booking = require('../bookings/booking.model').default;
    
    let allKeys: string[] = [];
    let sfMap: Record<string, string> = {};
    
    seriesFares.forEach(sf => {
      const sfObjectIdStr = sf._id.toString();
      const tDate = sf.travelDate ? new Date(sf.travelDate).toISOString().split('T')[0] : '';
      
      allKeys.push(`SF_${sfObjectIdStr}`, sfObjectIdStr, `SF_${sf.sfId}`, sf.sfId);
      sfMap[`SF_${sfObjectIdStr}`] = tDate;
      sfMap[sfObjectIdStr] = tDate;
      sfMap[`SF_${sf.sfId}`] = tDate;
      sfMap[sf.sfId] = tDate;
    });

    const bookings = await Booking.find({
      status: { $in: ['CONFIRMED', 'TICKETING_IN_PROGRESS', 'PENDING', 'ACTIVE'] },
      'details.flight_keys': { $in: allKeys }
    }).lean();

    let manifest: any[] = [];
    bookings.forEach((booking: any) => {
      let matchedTravelDate = '';
      if (booking.details && booking.details.flight_keys) {
        for (let key of booking.details.flight_keys) {
          if (sfMap[key]) {
            matchedTravelDate = sfMap[key];
            break;
          }
        }
      }

      if (booking.details && booking.details.passengers) {
        booking.details.passengers.forEach((pax: any) => {
          manifest.push({
            id: Math.random().toString(36).substr(2, 9),
            title: pax.name.split(' ')[0] || '',
            gender: pax.gender || 'Unknown',
            firstName: pax.name.substring(pax.name.indexOf(' ') + 1) || pax.name,
            lastName: '',
            dob: pax.dob || '',
            type: pax.type || 'Adult',
            pnr: booking.details.pnr || booking.bookingId,
            ticketId: booking.bookingId,
            passportNo: pax.passportNum || '',
            passportExpiry: pax.passportExpiry || '',
            passportIssuance: '',
            remarks: booking.bookingId,
            travelDate: matchedTravelDate || booking.date || '',
            bookingDate: booking.createdAt ? new Date(booking.createdAt).toISOString().split('T')[0] : ''
          });
        });
      }
    });

    let summary = null;
    if (seriesFares.length === 1 && searchId) {
      summary = {
        flight: seriesFares[0].airline + ' - ' + seriesFares[0].flightNo,
        sector: seriesFares[0].origin + '-' + seriesFares[0].destination,
        travelDate: seriesFares[0].travelDate,
        pnr: seriesFares[0].airlinePnr
      };
    }

    res.json({
      seriesFare: summary,
      manifest
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getArchivedFares = async (req: AuthRequest, res: Response) => {
  try {
    const archives = await SeriesFare.find({ isArchived: true }).sort({ updatedAt: -1 });
    res.json(archives);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const toggleArchiveStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { isArchived } = req.body;
    const fare = await SeriesFare.findByIdAndUpdate(id, { isArchived }, { new: true });
    if (!fare) return res.status(404).json({ message: 'Not found' });
    res.json(fare);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getSlowMovingSectors = async (req: AuthRequest, res: Response) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(today.getDate() + 7);
    nextWeek.setHours(23, 59, 59, 999);

    const sectors = await SeriesFare.find({
      status: 'Active',
      isArchived: { $ne: true },
      travelDate: { $gte: today, $lte: nextWeek }
    });

    const slowMoving = sectors.filter(sector => {
      const sold = sector.totalSeats - sector.availableSeats;
      const sellPercent = (sold / (sector.totalSeats || 1)) * 100;
      return sellPercent < 30;
    }).map(sector => {
      const sold = sector.totalSeats - sector.availableSeats;
      const sellPercent = (sold / (sector.totalSeats || 1)) * 100;
      const tDate = new Date(sector.travelDate);
      tDate.setHours(0, 0, 0, 0);
      const diffTime = tDate.getTime() - today.getTime();
      const daysToDeparture = Math.round(diffTime / (1000 * 60 * 60 * 24));
      return {
        id: sector._id,
        sfId: sector.sfId,
        airline: sector.airline,
        sector: sector.origin + ' - ' + sector.destination,
        travelDate: sector.travelDate,
        daysToDeparture,
        totalSeats: sector.totalSeats,
        soldSeats: sold,
        sellPercent: Math.round(sellPercent),
        pnr: sector.airlinePnr,
        price: sector.adtFare,
        supplierName: sector.supplierName
      };
    });
    slowMoving.sort((a, b) => a.daysToDeparture - b.daysToDeparture);
    res.json(slowMoving);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkUpdateStatus = async (req: AuthRequest, res: Response) => {
  try {
    const { ids, status } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ message: 'No IDs provided' });
    let query: any = { _id: { $in: ids } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    const affectedFares =
      status === 'Cancelled' || status === 'Inactive'
        ? await SeriesFare.find(query).lean()
        : [];
    await SeriesFare.updateMany(query, { $set: { status } });
    clearFlightSearchCache();
    clearB2BFlightSearchCache();

    for (const sf of affectedFares) {
      const tDate = sf.travelDate ? new Date(sf.travelDate).toISOString().split('T')[0] : '';
      notifyB2BPartnersOfFlightChange({
        seriesFareId: sf._id,
        sfId: sf.sfId,
        origin: sf.origin,
        destination: sf.destination,
        airline: sf.airline,
        eventType: 'FLIGHT_CANCELLED',
        oldSchedule: {
          travelDate: tDate,
          departureTime: sf.departureTime,
          arrivalTime: sf.arrivalTime,
          flightNo: sf.flightNo,
          status: sf.status,
        },
        newSchedule: {
          travelDate: tDate,
          departureTime: sf.departureTime,
          arrivalTime: sf.arrivalTime,
          flightNo: sf.flightNo,
          status,
        },
      }).catch(() => {});
    }

    res.json({ message: 'Status updated successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkArchiveFares = async (req: AuthRequest, res: Response) => {
  try {
    console.log('--- BULK ARCHIVE REQUEST ---', req.body);
    const { ids, isArchived } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ message: 'No IDs provided' });
    let query: any = { _id: { $in: ids } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    console.log('--- BULK ARCHIVE QUERY ---', JSON.stringify(query));
    const updateResult = await SeriesFare.updateMany(query, { $set: { isArchived } });
    clearFlightSearchCache();
    clearB2BFlightSearchCache();
    console.log('--- BULK ARCHIVE RESULT ---', updateResult);
    res.json({ message: 'Archive status updated successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkModifyFares = async (req: AuthRequest, res: Response) => {
  try {
    const { ids, updates } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ message: 'No IDs provided' });
    let query: any = { _id: { $in: ids } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    await SeriesFare.updateMany(query, { $set: updates });
    clearFlightSearchCache();
    clearB2BFlightSearchCache();
    res.json({ message: 'Fares modified successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkConnectFares = async (req: AuthRequest, res: Response) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length < 2) return res.status(400).json({ message: 'Select at least 2 flights to connect' });
    const connectionId = 'CXN-' + Math.random().toString(36).substring(2, 9).toUpperCase();
    let query: any = { _id: { $in: ids } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    await SeriesFare.updateMany(query, { $set: { connectionId } });
    res.json({ message: 'Linked successfully under ' + connectionId });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const bulkDeleteFares = async (req: AuthRequest, res: Response) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ message: 'No IDs provided' });
    let query: any = { _id: { $in: ids } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    await SeriesFare.deleteMany(query);
    res.json({ message: 'Permanently deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const runAutoSync = async (req: AuthRequest, res: Response) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let query: any = { status: 'Active', travelDate: { $lt: today } };
    if (req.user && !req.user.roles?.includes('SUPER_ADMIN')) {
      query.supplierId = req.user.roles?.includes('SUPPLIER_STAFF') ? req.user.supplierOwnerId : req.user._id;
    }
    const result = await SeriesFare.updateMany(query, { $set: { status: 'Expired' } });
    res.json({ message: 'Cleanup Complete. Marked ' + result.modifiedCount + ' flights as Expired.' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};


// @desc    Get real-time seat map for a Series Fare flight
// @route   GET /api/series-fares/:id/seats  (public - no auth needed for checkout)
// @access  Public
export const getSeriesFareSeats = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Find by _id or sfId
    const sf = await SeriesFare.findOne({
      $or: [{ _id: id.length === 24 ? id : null }, { sfId: id }]
    }).select('totalSeats availableSeats sfId airlinePnr origin destination travelDate airline flightNo').lean() as any;

    if (!sf) return res.status(404).json({ message: 'Series Fare not found' });

    // Fetch all confirmed bookings for this SF flight to get booked seat numbers
    const Booking = require('../bookings/booking.model').default;
    const bookings = await Booking.find({
      status: { $in: ['CONFIRMED', 'TICKETING_IN_PROGRESS'] },
      'details.flight_keys': { $in: [`SF_${sf.sfId}`, sf.sfId, id] }
    }).select('details.seats').lean();

    // Collect all booked seat IDs
    const bookedSeats: string[] = [];
    bookings.forEach((b: any) => {
      if (b.details?.seats && Array.isArray(b.details.seats)) {
        bookedSeats.push(...b.details.seats);
      }
    });

    res.json({
      totalSeats: sf.totalSeats,
      availableSeats: sf.availableSeats,
      bookedSeats: [...new Set(bookedSeats)], // deduplicate
      sfInfo: {
        sfId: sf.sfId,
        airline: sf.airline,
        flightNo: sf.flightNo,
        origin: sf.origin,
        destination: sf.destination,
        travelDate: sf.travelDate,
      }
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Atomically hold seats for a user
// @route   POST /api/series-fares/:id/hold
// @access  Private
export const holdSeats = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { paxCount } = req.body;
    const userId = req.user?._id;

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    if (!paxCount || paxCount < 1) return res.status(400).json({ message: 'Invalid passenger count' });

    // Check if user already holds these seats for this exact flight and is ACTIVE
    const existingHold = await SeatHold.findOne({ userId, flightId: id, status: 'ACTIVE' });
    if (existingHold) {
      if (new Date() < existingHold.expiresAt) {
        // Still valid, return it
        return res.json({ message: 'Hold active', hold: existingHold });
      } else {
        // Expired, mark it as EXPIRED and release seats
        existingHold.status = 'EXPIRED';
        await existingHold.save();
        await SeriesFare.updateOne({ _id: id }, { $inc: { availableSeats: existingHold.paxCount } });
      }
    }

    // Attempt to atomically decrement availableSeats
    const sf = await SeriesFare.findOneAndUpdate(
      { _id: id, availableSeats: { $gte: paxCount } },
      { $inc: { availableSeats: -paxCount } },
      { new: true }
    );

    if (!sf) {
      return res.status(400).json({ message: 'Not enough seats available' });
    }

    if (sf.availableSeats === 0) {
      await SeriesFare.updateOne({ _id: sf._id }, { status: 'SoldOut' });
    }
    clearFlightSearchCache();

    // 10 minutes from now
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    const hold = new SeatHold({
      userId,
      flightId: sf._id,
      paxCount,
      lockedFare: sf.adtFare, // Can expand to chd/inf if needed
      status: 'ACTIVE',
      expiresAt
    });

    await hold.save();

    res.json({ message: 'Seats held successfully', hold });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Release held seats manually
// @route   POST /api/series-fares/:id/release-hold
// @access  Private
export const releaseHoldSeats = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?._id;

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });

    const hold = await SeatHold.findOne({ userId, flightId: id, status: 'ACTIVE' });
    
    if (hold) {
      hold.status = 'RELEASED';
      await hold.save();
      // Atomically give the seats back and restore status to Active
      await SeriesFare.updateOne({ _id: id }, { $inc: { availableSeats: hold.paxCount }, $set: { status: 'Active' } });
      clearFlightSearchCache();
      return res.json({ message: 'Seats released successfully' });
    }

    res.json({ message: 'No active hold found' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Block or release supplier seats on a SeriesFare (pure inventory, zero wallet deduction)
// @route   POST /api/series-fare/:id/seat-block
// @access  Private (Supplier / Admin)
export const toggleSeatBlock = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const action = String(req.body?.action || '').toUpperCase();
    const count = Math.floor(Number(req.body?.count));

    if (!['BLOCK', 'RELEASE'].includes(action)) {
      return res.status(400).json({ message: 'Invalid action. Use BLOCK or RELEASE.' });
    }
    if (!Number.isFinite(count) || count < 1) {
      return res.status(400).json({ message: 'Seat count must be at least 1.' });
    }

    let updated: any = null;
    if (action === 'BLOCK') {
      updated = await SeriesFare.findOneAndUpdate(
        { _id: id, availableSeats: { $gte: count } },
        { $inc: { availableSeats: -count, blockedSeats: count } },
        { new: true }
      );
      if (!updated) {
        return res.status(400).json({ message: 'Not enough available seats to block.' });
      }
      if (updated.availableSeats === 0 && updated.status === 'Active') {
        updated.status = 'SoldOut';
        await updated.save();
      }
    } else {
      updated = await SeriesFare.findOneAndUpdate(
        { _id: id, blockedSeats: { $gte: count } },
        { $inc: { availableSeats: count, blockedSeats: -count } },
        { new: true }
      );
      if (!updated) {
        return res.status(400).json({ message: 'Cannot release more seats than currently blocked.' });
      }
      if (updated.availableSeats > 0 && updated.status === 'SoldOut') {
        updated.status = 'Active';
        await updated.save();
      }
    }

    clearFlightSearchCache();
    return res.json({
      success: true,
      fare: updated,
      message: action === 'BLOCK'
        ? `Blocked ${count} seat(s). They are now removed from live search.`
        : `Released ${count} seat(s) back to live inventory.`
    });
  } catch (error: any) {
    return res.status(500).json({ message: error.message || 'Failed to update blocked seats' });
  }
};
