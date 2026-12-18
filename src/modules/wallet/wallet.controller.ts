import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth.middleware';
import User from '../users/user.model';
import Transaction from './wallet.model';
import TopUpOrder from './topUpOrder.model';
import { OfflineTopUpRequest } from './offlineTopUp.model';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import { createAdminNotification } from '../notifications/notification.controller';
import { WithdrawalRequest } from './withdrawalRequest.model';
import { sendWalletTopupEmail, sendWalletRequestStatusEmail } from '../../utils/email.service';

// @desc    Get user wallet and transactions (with date & type filter support)
// @route   GET /api/wallet
// @access  Private
export const getWallet = async (req: AuthRequest, res: Response) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const { month, year, type } = req.query;
    const filter: any = { user: req.user._id };

    // Month & Year Filter
    if (year && month && String(year) !== 'ALL' && String(month) !== 'ALL') {
      const y = parseInt(year as string, 10);
      const m = parseInt(month as string, 10) - 1; // 0-indexed month
      const startDate = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
      const endDate = new Date(Date.UTC(y, m + 1, 1, 0, 0, 0, 0));
      filter.date = { $gte: startDate, $lt: endDate };
    } else if (year && String(year) !== 'ALL') {
      const y = parseInt(year as string, 10);
      const startDate = new Date(Date.UTC(y, 0, 1, 0, 0, 0, 0));
      const endDate = new Date(Date.UTC(y + 1, 0, 1, 0, 0, 0, 0));
      filter.date = { $gte: startDate, $lt: endDate };
    }

    // Transaction Type Filter (REFUND, CREDIT, DEBIT, FAILED, ALL)
    if (type && String(type).toUpperCase() !== 'ALL') {
      const t = String(type).toUpperCase();
      if (t === 'REFUND') {
        filter.type = 'CREDIT';
        filter.description = { $regex: /refund/i };
      } else if (t === 'FAILED') {
        filter.$or = [
          { description: { $regex: /fail/i } },
          { status: 'FAILED' }
        ];
      } else if (t === 'CREDIT') {
        filter.type = 'CREDIT';
        filter.description = { $not: { $regex: /refund/i } };
      } else if (t === 'DEBIT') {
        filter.type = 'DEBIT';
      }
    }

    const transactions = await Transaction.find(filter).sort({ date: -1 }).limit(200).lean();

    res.json({
      balance: user.walletBalance,
      currency: 'INR',
      transactions,
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Add money to wallet (DEPRECATED & SECURED)
// @route   POST /api/wallet/add
// @access  Private (Blocked for security)
export const addMoney = async (req: AuthRequest, res: Response) => {
  console.warn(`[SECURITY ALERT] Unauthorized attempt to invoke /api/wallet/add by user: ${req.user?._id}`);
  return res.status(403).json({ 
    message: 'Direct balance addition is forbidden. Use official online top-up or admin recharge channels.' 
  });
};

// @desc    Create Razorpay Order for Wallet Top-up
// @route   POST /api/wallet/create-order
// @access  Private
export const createTopUpOrder = async (req: AuthRequest, res: Response) => {
  try {
    const { amount, paymentMethod } = req.body; // amount is the base top-up amount
    if (!amount || amount <= 0) {
      return res.status(400).json({ message: 'Invalid amount' });
    }

    // Calculate Surcharge based on payment method
    let surcharge = 0;
    if (paymentMethod && paymentMethod !== 'UPI') {
      surcharge = amount * 0.02; // 2% convenience fee for non-UPI
    }
    const totalPayable = Math.round(amount + surcharge);

    const razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID || '',
      key_secret: process.env.RAZORPAY_KEY_SECRET || ''
    });

    const options = {
      amount: totalPayable * 100, // in paise
      currency: 'INR',
      receipt: `w_${req.user._id.toString().slice(-6)}_${Date.now()}`,
      notes: {
        userId: req.user._id.toString(),
        baseAmount: String(amount),
        surcharge: String(surcharge),
        purpose: 'WALLET_TOPUP'
      }
    };

    const order = await razorpay.orders.create(options);
    
    // Persist TopUpOrder record server-side to prevent reliance on client payload or gateway notes
    await TopUpOrder.create({
      orderId: order.id,
      user: req.user._id,
      baseAmount: amount,
      surcharge,
      totalPayable,
      currency: order.currency,
      status: 'CREATED'
    });

    res.json({
      orderId: order.id,
      amount: totalPayable,
      baseAmount: amount,
      surcharge: surcharge,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID
    });
  } catch (error: any) {
    console.error('Razorpay Error:', error);
    res.status(500).json({ message: error.message || 'Failed to create order' });
  }
};

// @desc    Verify Wallet Top-up Payment (HARDENED & IDEMPOTENT)
// @route   POST /api/wallet/verify-payment
// @access  Private
export const verifyTopUpPayment = async (req: AuthRequest, res: Response) => {
  try {
    const { 
      razorpay_order_id, 
      razorpay_payment_id, 
      razorpay_signature,
      paymentMethod
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ message: 'Missing payment verification credentials' });
    }

    // 1. Idempotency Check: Prevent duplicate crediting of the same payment ID
    const existingTx = await Transaction.findOne({ razorpayPaymentId: razorpay_payment_id });
    if (existingTx) {
      const existingUser = await User.findById(req.user._id);
      return res.status(200).json({
        message: 'Payment was already processed and credited',
        balance: existingUser?.walletBalance,
        transaction: existingTx,
        alreadyProcessed: true
      });
    }

    // 2. Cryptographic signature check with Timing-Safe comparison
    const secret = process.env.RAZORPAY_KEY_SECRET || '';
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(`${razorpay_order_id}|${razorpay_payment_id}`);
    const generated_signature = hmac.digest('hex');

    const isSigValid = 
      generated_signature.length === razorpay_signature.length &&
      crypto.timingSafeEqual(Buffer.from(generated_signature), Buffer.from(razorpay_signature));

    if (!isSigValid) {
      return res.status(400).json({ message: 'Invalid payment signature' });
    }

    // 3. Atomic Database-Level Order Lock (prevents race condition between client and webhook)
    const topUpOrder = await TopUpOrder.findOneAndUpdate(
      { orderId: razorpay_order_id, user: req.user._id, status: 'CREATED' },
      { $set: { status: 'CREDITED', paymentId: razorpay_payment_id } },
      { new: true }
    );

    if (!topUpOrder) {
      const alreadyCredited = await TopUpOrder.findOne({ orderId: razorpay_order_id, status: 'CREDITED' });
      if (alreadyCredited) {
        const user = await User.findById(req.user._id);
        const tx = await Transaction.findOne({ razorpayOrderId: razorpay_order_id });
        return res.status(200).json({
          message: 'Payment was already processed and credited',
          balance: user?.walletBalance,
          transaction: tx,
          alreadyProcessed: true
        });
      }
      return res.status(404).json({ message: 'Valid uncredited top-up order not found for this user' });
    }

    // 4. Server-side Verification with Razorpay Gateway
    const razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID || '',
      key_secret: process.env.RAZORPAY_KEY_SECRET || ''
    });

    let order: any;
    let payment: any;
    try {
      order = await razorpay.orders.fetch(razorpay_order_id);
      payment = await razorpay.payments.fetch(razorpay_payment_id);
    } catch (fetchErr: any) {
      console.error('Failed to fetch order/payment from Razorpay:', fetchErr);
      // Revert status to CREATED so user/webhook can retry
      await TopUpOrder.updateOne({ _id: topUpOrder._id }, { $set: { status: 'CREATED' } });
      return res.status(502).json({ message: 'Unable to verify order with payment gateway' });
    }

    if (!order || !payment) {
      await TopUpOrder.updateOne({ _id: topUpOrder._id }, { $set: { status: 'CREATED' } });
      return res.status(404).json({ message: 'Payment record not found at gateway' });
    }

    if (payment.order_id !== razorpay_order_id) {
      await TopUpOrder.updateOne({ _id: topUpOrder._id }, { $set: { status: 'FAILED' } });
      return res.status(400).json({ message: 'Payment ID does not match specified Order ID' });
    }

    if (payment.status !== 'captured' && payment.status !== 'authorized') {
      await TopUpOrder.updateOne({ _id: topUpOrder._id }, { $set: { status: 'CREATED' } });
      return res.status(400).json({ message: `Payment is not in an authorized state: ${payment.status}` });
    }

    // 5. Amount derived from server-side persisted TopUpOrder
    const verifiedBaseAmount = topUpOrder.baseAmount;
    const verifiedSurcharge = topUpOrder.surcharge;

    // 5. Atomic Mongoose Session Transaction
    const mongoose = require('mongoose');
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const user = await User.findByIdAndUpdate(
        req.user._id,
        { $inc: { walletBalance: verifiedBaseAmount } },
        { session, new: true }
      );

      if (!user) {
        await session.abortTransaction();
        session.endSession();
        return res.status(404).json({ message: 'User not found' });
      }

      const transaction = await Transaction.create([{
        user: user._id,
        type: 'CREDIT',
        amount: verifiedBaseAmount,
        description: `Wallet Top-up via ${paymentMethod || payment.method?.toUpperCase() || 'Razorpay'}`,
        paymentMethod: paymentMethod || payment.method?.toUpperCase() || 'RAZORPAY',
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        surcharge: verifiedSurcharge
      }], { session });

      await session.commitTransaction();
      session.endSession();

      res.json({
        message: 'Payment verified and wallet credited successfully',
        balance: user.walletBalance,
        transaction: transaction[0]
      });
    } catch (txErr: any) {
      await session.abortTransaction();
      session.endSession();
      if (txErr.code === 11000) {
        return res.status(200).json({ message: 'Payment already credited concurrently' });
      }
      throw txErr;
    }
  } catch (error: any) {
    console.error('Wallet verify payment error:', error);
    res.status(500).json({ message: error.message || 'Verification failed' });
  }
};



// @desc    Submit an offline topup request (Agent)
// @route   POST /api/wallet/offline-topup
// @access  Private (B2B Agent)
export const submitOfflineTopUp = async (req: AuthRequest, res: Response) => {
  try {
    const { amount, paymentMode, referenceNumber, depositedBank, depositedAccountNo, chequeNumber, remarks } = req.body;
    const numericAmount = Number(amount);
    
    if (!Number.isFinite(numericAmount) || numericAmount < 1 || !paymentMode || typeof paymentMode !== 'string') {
      return res.status(400).json({ message: 'Valid amount (minimum ₹1) and payment mode are required' });
    }

    const trimmedRef = typeof referenceNumber === 'string' ? referenceNumber.trim() : '';
    if (trimmedRef) {
      const duplicate = await OfflineTopUpRequest.findOne({
        referenceNumber: trimmedRef,
        status: { $in: ['PENDING', 'APPROVED'] }
      }).lean();
      if (duplicate) {
        return res.status(400).json({ message: 'A top-up request with this reference / UTR number already exists' });
      }
    }

    const request = new OfflineTopUpRequest({
      agentId: req.user._id,
      amount: numericAmount,
      paymentMode,
      referenceNumber: trimmedRef || referenceNumber,
      depositedBank,
      depositedAccountNo,
      chequeNumber,
      remarks,
      status: 'PENDING'
    });

    await request.save();

    await createAdminNotification(
      'Wallet Recharge Request',
      `${req.user.name} requested an offline top-up of ₹${amount}.`,
      'SYSTEM',
      '/admin/offline-topups'
    );

    res.status(201).json({ message: 'Top-up request submitted successfully', request });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all offline topup requests (Admin)
// @route   GET /api/wallet/offline-topup
// @access  Private (Admin)
export const getOfflineTopUps = async (req: AuthRequest, res: Response) => {
  try {
    const { status } = req.query;
    const filter: any = {};
    if (status) filter.status = status;
    
    const requests = await OfflineTopUpRequest.find(filter)
      .populate('agentId', 'name email agencyName agencyCode')
      .populate('processedBy', 'name')
      .sort({ createdAt: -1 })
      .lean();
      
    res.json(requests);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get logged in agent's offline topup requests
// @route   GET /api/wallet/offline-topup/my-requests
// @access  Private (B2B Agent)
export const getMyOfflineTopUps = async (req: AuthRequest, res: Response) => {
  try {
    const requests = await OfflineTopUpRequest.find({ agentId: req.user._id })
      .sort({ createdAt: -1 })
      .lean();
      
    res.json(requests);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Approve offline topup request
// @route   PUT /api/wallet/offline-topup/:id/approve
// @access  Private (Admin)
export const approveOfflineTopUp = async (req: AuthRequest, res: Response) => {
  try {
    const request = await OfflineTopUpRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'PENDING' },
      {
        $set: {
          status: 'APPROVED',
          processedBy: req.user._id,
          processedAt: new Date()
        }
      },
      { new: true }
    );

    if (!request) {
      const existing = await OfflineTopUpRequest.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: 'Request not found' });
      return res.status(400).json({ message: 'Request already processed' });
    }

    const agent = await User.findByIdAndUpdate(
      request.agentId,
      { $inc: { walletBalance: request.amount } },
      { new: true }
    );
    if (!agent) {
      await OfflineTopUpRequest.findByIdAndUpdate(request._id, {
        $set: { status: 'PENDING' },
        $unset: { processedBy: '', processedAt: '' }
      });
      return res.status(404).json({ message: 'Agent not found' });
    }

    // Create Transaction
    await Transaction.create({
      user: agent._id,
      amount: request.amount,
      type: 'CREDIT',
      description: `Manual Top-Up (${request.paymentMode}) Approved. Ref: ${request.referenceNumber || request.chequeNumber || 'N/A'}`,
      paymentMethod: request.paymentMode,
      surcharge: 0
    });

    try {
      await sendWalletTopupEmail(
        agent.email,
        agent.name || 'Agent',
        request.amount,
        agent.walletBalance,
        request.referenceNumber || request.chequeNumber || 'N/A'
      );
    } catch (e) {
      console.error('Failed to send topup email:', e);
    }

    res.json({ message: 'Request approved and wallet credited', request });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Reject offline topup request
// @route   PUT /api/wallet/offline-topup/:id/reject
// @access  Private (Admin)
export const rejectOfflineTopUp = async (req: AuthRequest, res: Response) => {
  try {
    const request = await OfflineTopUpRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'PENDING' },
      {
        $set: {
          status: 'REJECTED',
          processedBy: req.user._id,
          processedAt: new Date()
        }
      },
      { new: true }
    );
    if (!request) {
      const existing = await OfflineTopUpRequest.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: 'Request not found' });
      return res.status(400).json({ message: 'Request already processed' });
    }

    try {
      const agent = await User.findById(request.agentId).select('email name').lean();
      if (agent?.email) {
        await sendWalletRequestStatusEmail(
          agent.email,
          agent.name || 'Agent',
          'Offline Top-Up',
          'REJECTED',
          request.amount,
          `Ref: ${request.referenceNumber || request.chequeNumber || 'N/A'}`
        );
      }
    } catch (e) {
      console.error('Failed to send offline top-up rejection email:', e);
    }

    res.json({ message: 'Request rejected', request });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- WITHDRAWAL REQUESTS ---

// @desc    Submit withdrawal request
// @route   POST /api/wallet/withdrawal-request
// @access  Private (B2B Agent)
export const submitWithdrawalRequest = async (req: AuthRequest, res: Response) => {
  const numericAmount = Number(req.body.amount);
  let deductedUserId: any = null;
  try {
    const rawBankDetails = req.body.bankDetails;
    const bankDetails = typeof rawBankDetails === 'string'
      ? rawBankDetails.trim()
      : (rawBankDetails && typeof rawBankDetails === 'object' ? JSON.stringify(rawBankDetails) : '');
    if (!Number.isFinite(numericAmount) || numericAmount < 1) return res.status(400).json({ message: 'Minimum withdrawal amount is ₹1' });
    if (!bankDetails) return res.status(400).json({ message: 'Bank details required' });

    // Atomically deduct balance only if sufficient funds exist
    const agent = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $gte: numericAmount } },
      { $inc: { walletBalance: -numericAmount } },
      { new: true }
    );
    if (!agent) {
      const existing = await User.findById(req.user._id).select('walletBalance').lean();
      if (!existing) return res.status(404).json({ message: 'Agent not found' });
      return res.status(400).json({ message: 'Insufficient wallet balance' });
    }
    deductedUserId = agent._id;

    const request = new WithdrawalRequest({
      agentId: req.user._id,
      amount: numericAmount,
      bankDetails,
    });
    await request.save();

    await Transaction.create({
      user: agent._id,
      amount: numericAmount,
      type: 'DEBIT',
      description: `Withdrawal Request Submitted (Pending Approval)`,
      paymentMethod: 'BANK_TRANSFER'
    });

    await createAdminNotification(
      'Withdrawal Request',
      `${req.user.name} requested a withdrawal of ₹${numericAmount}.`,
      'SYSTEM',
      '/admin/withdrawals'
    );

    res.status(201).json(request);
  } catch (error: any) {
    // Rollback deducted balance if saving withdrawal request or transaction fails
    if (deductedUserId && Number.isFinite(numericAmount) && numericAmount > 0) {
      await User.findByIdAndUpdate(deductedUserId, { $inc: { walletBalance: numericAmount } }).catch((rollbackErr) => {
        console.error('[CRITICAL] Failed to rollback withdrawal balance:', rollbackErr);
      });
    }
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get logged in agent's withdrawal requests
// @route   GET /api/wallet/withdrawal-requests
// @access  Private (B2B Agent)
export const getMyWithdrawalRequests = async (req: AuthRequest, res: Response) => {
  try {
    const requests = await WithdrawalRequest.find({ agentId: req.user._id }).sort({ createdAt: -1 }).lean();
    res.json(requests);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all withdrawal requests
// @route   GET /api/wallet/admin/withdrawals
// @access  Private (Admin)
export const getAllWithdrawalRequests = async (req: AuthRequest, res: Response) => {
  try {
    const query: any = req.query.status ? { status: req.query.status as string } : {};
    const requests = await WithdrawalRequest.find(query)
      .populate('agentId', 'name email agencyName')
      .sort({ createdAt: -1 })
      .lean();
    res.json(requests);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update withdrawal request status
// @route   PUT /api/wallet/admin/withdrawals/:id
// @access  Private (Admin)
export const updateWithdrawalRequest = async (req: AuthRequest, res: Response) => {
  try {
    const { status, adminRemarks } = req.body; // 'APPROVED' or 'REJECTED'
    if (status !== 'APPROVED' && status !== 'REJECTED') {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const request = await WithdrawalRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'PENDING' },
      { $set: { status, adminRemarks } },
      { new: true }
    );
    
    if (!request) {
      const existing = await WithdrawalRequest.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ message: 'Request not found' });
      return res.status(400).json({ message: `Request already ${existing.status}` });
    }
    
    if (status === 'REJECTED') {
      // Atomically refund the wallet
      const agent = await User.findByIdAndUpdate(
        request.agentId,
        { $inc: { walletBalance: request.amount } },
        { new: true }
      );
      if (agent) {
        await Transaction.create({
          user: agent._id,
          amount: request.amount,
          type: 'CREDIT',
          description: `Withdrawal Request Rejected (Refunded)`,
          paymentMethod: 'BANK_TRANSFER'
        });
      }
    }

    try {
      const agent = await User.findById(request.agentId).select('email name').lean();
      if (agent?.email) {
        await sendWalletRequestStatusEmail(
          agent.email,
          agent.name || 'Agent',
          'Withdrawal',
          status,
          request.amount,
          status === 'REJECTED'
            ? `Amount refunded to your wallet.${adminRemarks ? ` Remarks: ${adminRemarks}` : ''}`
            : adminRemarks || 'Processed via Bank Transfer'
        );
      }
    } catch (e) {
      console.error('Failed to send withdrawal status email:', e);
    }
    
    res.json(request);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Admin manually recharge an agent's wallet
// @route   POST /api/wallet/admin/recharge
// @access  Private (Admin)
export const adminRechargeWallet = async (req: AuthRequest, res: Response) => {
  try {
    const { agencyId, amount, paymentMode, processingFee, remarks } = req.body;

    if (!agencyId || !amount) {
      return res.status(400).json({ message: 'Agency ID and Amount are required' });
    }

    const targetUser = await User.findById(agencyId);
    if (!targetUser) {
      return res.status(404).json({ message: 'Agency/User not found' });
    }

    const numericAmount = Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({ message: 'Invalid amount' });
    }

    const numericFee = Number(processingFee || 0);
    const totalCredit = numericAmount + numericFee;

    // Update user wallet balance
    targetUser.walletBalance = (targetUser.walletBalance || 0) + totalCredit;
    await targetUser.save();

    // Log transaction
    const transaction = new Transaction({
      user: targetUser._id,
      amount: totalCredit,
      type: 'CREDIT',
      description: remarks ? `Wallet recharge via ${paymentMode || 'Admin'} - ${remarks.trim()}` : `Wallet recharge via ${paymentMode || 'Admin'}`.trim(),
      balanceAfter: targetUser.walletBalance,
      referenceId: `ADM-RECHARGE-${Date.now()}`,
    });
    await transaction.save();

    res.json({
      message: 'Wallet recharged successfully',
      walletBalance: targetUser.walletBalance,
      transaction
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

