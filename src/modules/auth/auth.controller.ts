import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../users/user.model';
import { getAuth } from 'firebase-admin/auth';
import { getApps } from 'firebase-admin/app';
import { sendOTP, sendWelcomeEmail, sendPasswordChangedEmail } from '../../utils/email.service';
import { getIo } from '../../config/socket';
import { createAdminNotification } from '../notifications/notification.controller';
import { checkLoginFailureLock, recordLoginFailure, clearLoginFailures } from '../../middleware/authRateLimit.middleware';

const generateSecureOtp = (): { plainOtp: string; hashedOtp: string } => {
  const plainOtp = crypto.randomInt(100000, 1000000).toString();
  const hashedOtp = crypto.createHash('sha256').update(plainOtp).digest('hex');
  return { plainOtp, hashedOtp };
};

const verifyOtpMatch = (storedOtp: string | undefined, inputOtp: string): boolean => {
  if (!storedOtp || !inputOtp) return false;
  const hashedInput = crypto.createHash('sha256').update(String(inputOtp).trim()).digest('hex');
  return storedOtp === hashedInput || storedOtp === String(inputOtp).trim();
};

const generateAccessToken = (id: string) => {
  return jwt.sign({ id }, process.env.JWT_SECRET as string, {
    expiresIn: '15m',
  });
};

const generateRefreshToken = (id: string) => {
  return jwt.sign({ id }, process.env.JWT_SECRET as string, {
    expiresIn: '30d',
  });
};

const sendTokenResponse = (user: any, statusCode: number, res: Response) => {
  const accessToken = generateAccessToken(user.id);
  const refreshToken = generateRefreshToken(user.id);
  const isProduction = process.env.NODE_ENV === 'production';

  res.cookie('jwt', refreshToken, {
    httpOnly: true,
    secure: isProduction, // Only true in production HTTPS
    sameSite: isProduction ? 'none' : 'lax', // 'lax' on localhost HTTP, 'none' on prod cross-origin
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });

  res.status(statusCode).json({
    _id: user.id,
    name: user.name,
    email: user.email,
    roles: user.roles,
    department: user.department,
    companyName: user.companyName,
    supplierOwnerId: user.supplierOwnerId,
    agentStatus: user.agentStatus,
    avatar: user.avatar,
    token: accessToken,
    refreshToken: refreshToken,
  });
};

export const registerUser = async (req: Request, res: Response) => {
  try {
    const { name, email, phone, password, role, companyName } = req.body;
    const allowedPublicRoles = ['USER', 'B2B_AGENT'];
    const targetRole = role || 'USER';
    if (!allowedPublicRoles.includes(targetRole)) {
      return res.status(403).json({ message: 'Role assignment not allowed during public registration.' });
    }

    let user = await User.findOne({ email });
    
    if (user) {
      if (user.isEmailVerified) {
        return res.status(400).json({ message: 'User already exists and is verified. Please login.' });
      }
      // If user exists but is not verified, we'll update their details and resend OTP
      user.name = name;
      user.phone = phone;
      user.password = password; // Will be hashed in pre-save hook
      user.roles = [targetRole];
      user.department = null;
      user.companyName = targetRole === 'B2B_AGENT' ? companyName : null;
      user.agentStatus = targetRole === 'B2B_AGENT' ? 'PENDING' : undefined;
    } else {
      let agentStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'INCOMPLETE' | undefined = undefined;
      if (targetRole === 'B2B_AGENT') {
        agentStatus = 'PENDING';
      }

      user = await User.create({
        name,
        email,
        phone,
        password,
        roles: [targetRole],
        department: null,
        companyName: targetRole === 'B2B_AGENT' ? companyName : null,
        agentStatus
      });
    }

    const io = getIo();
    if (io) {
      io.to('admin_dashboard').emit('activity', {
        message: `New ${targetRole === 'B2B_AGENT' ? 'Agent' : 'User'} Registered: ${name}`,
        type: 'USER',
        timestamp: new Date()
      });
    }

    await createAdminNotification(
      targetRole === 'B2B_AGENT' ? 'New Agent Registration' : 'New User Registration',
      `${name} (${email}) has registered on the portal.`,
      targetRole === 'B2B_AGENT' ? 'AGENT_REGISTRATION' : 'SYSTEM',
      targetRole === 'B2B_AGENT' ? '/admin/pending-users' : '/admin/users'
    );

    if (user) {
      // Auto-dispatch OTP email synchronously before sending response
      const config = await User.findOne({ roles: 'SUPER_ADMIN' }).lean();
      const expiryMinutes = config?.otpTime || 10;
      const { plainOtp, hashedOtp } = generateSecureOtp();
      
      user.otp = hashedOtp;
      user.otpExpiry = new Date(Date.now() + expiryMinutes * 60 * 1000);
      await user.save();
      
      try {
        await sendOTP(user.email, plainOtp, expiryMinutes);
      } catch (emailError: any) {
        // If it's a new user and email fails, delete them so they aren't stuck
        if (user.isNew || !user.isEmailVerified) {
           await User.deleteOne({ _id: user._id });
        }
        return res.status(500).json({ message: 'Failed to send OTP email. Please try again later or check your email settings.' });
      }

      res.status(201).json({
        _id: user.id,
        name: user.name,
        email: user.email,
        roles: user.roles,
        department: user.department,
        agentStatus: user.agentStatus,
        isEmailVerified: user.isEmailVerified,
        message: 'OTP sent to your email. Please verify to complete registration.'
      });
    } else {
      res.status(400).json({ message: 'Invalid user data' });
    }
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const registerAgent = async (req: Request, res: Response) => {
  try {
    const {
      companyName,
      firstName,
      lastName,
      phone,
      email,
      password,
      officeAddress,
      state,
      city,
      pincode,
      panNumber,
      panCardImage,
      idProofType,
      idProofImage,
      gstn,
      gstImage,
      remarks,
      portal,
    } = req.body;

    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({ message: 'An account with this email already exists' });
    }

    const name = `${firstName || ''} ${lastName || ''}`.trim() || companyName || 'Agent';

    const user = await User.create({
      name,
      firstName,
      lastName,
      email,
      phone,
      password: password || 'Agent@123',
      roles: [portal === 'supplier' ? 'SUPPLIER_AGENT' : 'B2B_AGENT'],
      companyName,
      officeAddress,
      state,
      city,
      pincode,
      panNumber,
      panCardImage,
      idProofType,
      idProofImage,
      gstn,
      gstImage,
      remarks,
      agentStatus: 'PENDING_APPROVAL',
      isApproved: false,
    });

    const io = getIo();
    if (io) {
      io.to('admin_dashboard').emit('activity', {
        message: `New Supplier Agent Registered: ${name}`,
        type: 'USER',
        timestamp: new Date()
      });
    }

    await createAdminNotification(
      'New Agent Registration',
      `${name} has applied to become an agent.`,
      'AGENT_REGISTRATION',
      '/admin/pending-users'
    );

    res.status(201).json({
      message: 'Agent registration submitted successfully. Please wait for Admin approval.',
      agentId: user._id,
      agentStatus: user.agentStatus,
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const loginUser = async (req: Request, res: Response) => {
  try {
    const { email, password, portal } = req.body;
    const lock = await checkLoginFailureLock(req, email);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSeconds));
      return res.status(429).json({
        message: lock.message,
        retryAfterSeconds: lock.retryAfterSeconds,
      });
    }

    const user = await User.findOne({ email });

    if (user && (await user.matchPassword(password))) {
      if (!user.isActive) {
        return res.status(401).json({ message: 'Account has been deactivated', status: 'INACTIVE' });
      }

      if (portal === 'admin' && !user.roles.includes('SUPER_ADMIN') && !user.roles.includes('SUB_ADMIN')) {
        return res.status(403).json({ message: 'Access denied. This portal is strictly reserved for Administrators.' });
      }
      if (portal === 'supplier' && !user.roles.includes('SUPPLIER_AGENT') && !user.roles.includes('SUPPLIER_STAFF')) {
        return res.status(403).json({ message: 'Access denied. Account is not registered as a Supplier.' });
      }
      if (portal === 'b2b' && !user.roles.includes('B2B_AGENT') && !user.roles.includes('SELLER')) {
        return res.status(403).json({ message: 'Access denied. Account is not registered as a B2B Agent.' });
      }

      if (user.roles.includes('USER') && !user.isEmailVerified) {
        return res.status(401).json({ 
          message: 'Please verify your email first. Use the OTP sent to your email.', 
          status: 'UNVERIFIED', 
          userId: user.id 
        });
      }

      if ((user.roles.includes('B2B_AGENT') || user.roles.includes('SUPPLIER_AGENT')) && user.agentStatus !== 'APPROVED') {
        return res.status(401).json({ 
          message: 'Your registration is pending approval from Admin.', 
          status: user.agentStatus || 'PENDING_APPROVAL' 
        });
      }

      await clearLoginFailures(req, email);
      sendTokenResponse(user, 200, res);
    } else {
      await recordLoginFailure(req, email);
      res.status(401).json({ message: 'Invalid email or password' });
    }
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const googleAuth = async (req: Request, res: Response) => {
  try {
    const { token, role } = req.body;
    const allowedPublicRoles = ['USER', 'B2B_AGENT'];
    if (role && !allowedPublicRoles.includes(role)) {
      return res.status(403).json({ message: 'Role assignment not allowed via Google login.' });
    }

    if (!token) {
      return res.status(400).json({ message: 'Firebase token is required' });
    }

    if (!getApps().length) {
       return res.status(500).json({ message: 'Firebase Admin not initialized on the server.' });
    }

    // Verify the Firebase ID token
    const decodedToken = await getAuth().verifyIdToken(token);
    const { email, name, picture } = decodedToken;

    if (!email) {
      return res.status(400).json({ message: 'No email found in Google account' });
    }

    // Check if user already exists
    let user = await User.findOne({ email });

    if (user) {
      if (role && !user.roles.includes(role)) {
        user.roles.push(role);
        if (role === 'B2B_AGENT' && !user.agentStatus) {
          user.agentStatus = 'PENDING';
        }
        await user.save();
      }
    } else {
      // Create a new user if they don't exist
      let agentStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'INCOMPLETE' | undefined = undefined;
      if (role === 'B2B_AGENT') {
        agentStatus = 'PENDING';
      }

      user = await User.create({
        name: name || 'User',
        email,
        roles: [role || 'USER'],
        avatar: picture || '',
        isEmailVerified: true,
        agentStatus
      });

      const io = getIo();
      if (io) {
        io.to('admin_dashboard').emit('activity', {
          message: `New ${role === 'B2B_AGENT' ? 'Agent' : 'User'} Registered (Google): ${name || 'User'}`,
          type: 'USER',
          timestamp: new Date()
        });
      }

      const isB2B = role === 'B2B_AGENT';
      await createAdminNotification(
        isB2B ? 'New Agent Registration' : 'New User Registration',
        `${name || 'User'} (${email}) signed up via Google.`,
        isB2B ? 'AGENT_REGISTRATION' : 'SYSTEM',
        isB2B ? '/admin/pending-users' : '/admin/users'
      );
    }

    if (!user.isActive) {
      return res.status(401).json({ message: 'Account has been deactivated', status: 'INACTIVE' });
    }

    if (user.roles.includes('B2B_AGENT') && user.agentStatus !== 'APPROVED') {
      return res.status(401).json({ message: 'Agent account pending approval', status: 'PENDING' });
    }

    // Generate JWT
    sendTokenResponse(user, 200, res);

  } catch (error: any) {
    console.error('Google Auth Error:', error);
    res.status(500).json({ message: 'Authentication failed. Please try again.' });
  }
};

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const user = await User.findOne({ email: req.body.email });
    if (!user) {
      // Prevent User Enumeration attacks
      return res.status(200).json({ 
        success: true, 
        message: 'If this email is registered, a verification OTP has been sent.' 
      });
    }

    const { portal } = req.body;
    if (portal === 'supplier') {
      if (!user.roles.includes('SUPPLIER_AGENT') && !user.roles.includes('SUPPLIER_STAFF')) {
        return res.status(403).json({ message: 'Email not registered as a Supplier.' });
      }
    } else if (portal === 'b2b') {
      if (!user.roles.includes('B2B_AGENT') && !user.roles.includes('SELLER')) {
        return res.status(403).json({ message: 'Email not registered as a B2B Agent.' });
      }
    } else if (portal === 'admin') {
      if (!user.roles.includes('SUPER_ADMIN') && !user.roles.includes('SUB_ADMIN')) {
        return res.status(403).json({ message: 'Unauthorized access.' });
      }
    }

    const config = await User.findOne({ roles: 'SUPER_ADMIN' }).lean();
    const expiryMinutes = config?.otpTime || 10;
    const { plainOtp, hashedOtp } = generateSecureOtp();

    user.otp = hashedOtp;
    user.otpExpiry = new Date(Date.now() + expiryMinutes * 60 * 1000);
    await user.save();

    await sendOTP(user.email, plainOtp, expiryMinutes);

    res.status(200).json({ 
      success: true, 
      message: 'OTP sent successfully to your email'
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { email, otp, password } = req.body;

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!user.otp || !user.otpExpiry) {
      return res.status(400).json({ message: 'No OTP generated for this user' });
    }

    if (Date.now() > user.otpExpiry.getTime()) {
      return res.status(400).json({ message: 'OTP has expired' });
    }

    if (!verifyOtpMatch(user.otp, otp)) {
      return res.status(400).json({ message: 'Invalid OTP' });
    }

    user.password = password;
    user.otp = undefined;
    user.otpExpiry = undefined;
    await user.save();

    try {
      await sendPasswordChangedEmail(user.email, user.name || 'User');
    } catch (e) {
      console.error('Failed to send password changed email:', e);
    }

    res.status(200).json({ success: true, message: 'Password reset successful' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const verifyRegistration = async (req: Request, res: Response) => {
  try {
    const { userId, otp } = req.body;

    if (!userId || !otp) {
      return res.status(400).json({ message: 'User ID and OTP are required' });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({ message: 'Email is already verified' });
    }

    if (!verifyOtpMatch(user.otp, otp)) {
      return res.status(400).json({ message: 'Invalid OTP' });
    }

    if (user.otpExpiry && new Date() > new Date(user.otpExpiry)) {
      return res.status(400).json({ message: 'OTP has expired' });
    }

    // Mark as verified and clear OTP
    user.isEmailVerified = true;
    user.otp = undefined;
    user.otpExpiry = undefined;
    await user.save();

    // Send Welcome Email
    try {
      await sendWelcomeEmail(user.email, user.name || 'User');
    } catch (e) {
      console.error('Failed to send welcome email:', e);
    }

    sendTokenResponse(user, 200, res);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};
export const refreshAccessToken = async (req: Request, res: Response) => {
  try {
    const refreshToken = 
      req.cookies?.jwt || 
      req.body?.refreshToken || 
      req.header('x-refresh-token');
    
    if (!refreshToken) {
      return res.status(401).json({ message: 'Not authorized, no refresh token' });
    }

    try {
      const decoded: any = jwt.verify(refreshToken, process.env.JWT_SECRET as string);
      const user = await User.findById(decoded.id);

      if (!user) {
        return res.status(401).json({ message: 'User not found' });
      }

      if (!user.isActive) {
        return res.status(401).json({ message: 'Account deactivated' });
      }

      const accessToken = generateAccessToken(user.id);
      const newRefreshToken = generateRefreshToken(user.id);
      const isProduction = process.env.NODE_ENV === 'production';

      res.cookie('jwt', newRefreshToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? 'none' : 'lax',
        maxAge: 30 * 24 * 60 * 60 * 1000,
      });

      res.json({ 
        token: accessToken,
        refreshToken: newRefreshToken,
      });
    } catch (err) {
      return res.status(401).json({ message: 'Not authorized, refresh token failed' });
    }
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const logoutUser = (req: Request, res: Response) => {
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie('jwt', '', {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    expires: new Date(0),
  });
  res.status(200).json({ message: 'Logged out successfully' });
};
