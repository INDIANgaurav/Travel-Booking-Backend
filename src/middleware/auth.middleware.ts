import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import User from '../modules/users/user.model';

export interface AuthRequest extends Request {
  user?: any;
}

export const protect = async (req: AuthRequest, res: Response, next: NextFunction) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded: any = jwt.verify(token, process.env.JWT_SECRET as string);
      req.user = await User.findById(decoded.id).select('-password');
      if (!req.user) {
        return res.status(401).json({ message: 'User not found or has been deleted' });
      }
      if (req.user.isActive === false) {
        return res.status(403).json({ message: 'Your account is suspended or deactivated. Please contact support.' });
      }
      return next();
    } catch (error) {
      return res.status(401).json({ message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, no token' });
  }
};

export const isAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user && req.user.roles && req.user.roles.includes('SUPER_ADMIN')) {
    next();
  } else {
    res.status(403).json({ message: 'Not authorized as an admin' });
  }
};

export const isAdminOrSubAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user && req.user.roles && (req.user.roles.includes('SUPER_ADMIN') || req.user.roles.includes('SUB_ADMIN'))) {
    next();
  } else {
    res.status(403).json({ message: 'Not authorized for this action' });
  }
};

export const isAdminOrSubAdminOrSupplier = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user && req.user.roles && (req.user.roles.includes('SUPER_ADMIN') || req.user.roles.includes('SUB_ADMIN') || req.user.roles.includes('SUPPLIER_AGENT') || req.user.roles.includes('SUPPLIER_STAFF'))) {
    next();
  } else {
    res.status(403).json({ message: 'Not authorized for this action' });
  }
};
