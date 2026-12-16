import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import connectDB from '../config/db';
import User from '../modules/users/user.model';

/**
 * One-time CLI script to seed the sole SUPER_ADMIN user in production/dev.
 * Usage: node dist/scripts/seedSuperAdmin.js <email> <password> [name]
 */
const seedSuperAdmin = async () => {
  const email = (process.argv[2] || process.env.SEED_ADMIN_EMAIL || '').trim();
  const password = process.argv[3] || process.env.SEED_ADMIN_PASSWORD || '';
  const name = (process.argv[4] || process.env.SEED_ADMIN_NAME || 'Super Admin').trim();

  if (!email || !password || password.length < 8) {
    console.error('Usage: node dist/scripts/seedSuperAdmin.js <email> <password(min 8 chars)> [name]');
    process.exit(1);
  }

  try {
    await connectDB();

    const existingSuperAdmin = await User.findOne({ roles: 'SUPER_ADMIN' }).lean();
    if (existingSuperAdmin) {
      console.log(`SUPER_ADMIN already exists (${existingSuperAdmin.email}). Skipping creation to preserve single-admin rule.`);
      await mongoose.disconnect();
      process.exit(0);
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      existingUser.roles = ['SUPER_ADMIN'];
      existingUser.password = password;
      existingUser.isActive = true;
      existingUser.isEmailVerified = true;
      existingUser.isPhoneVerified = true;
      await existingUser.save();
      console.log(`Promoted existing user ${email} to sole SUPER_ADMIN.`);
    } else {
      await User.create({
        name,
        email,
        phone: '9999999999',
        password,
        roles: ['SUPER_ADMIN'],
        isActive: true,
        isEmailVerified: true,
        isPhoneVerified: true,
        agentStatus: 'APPROVED',
      });
      console.log(`Created sole SUPER_ADMIN: ${email}`);
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err: any) {
    console.error('Failed to seed SUPER_ADMIN:', err?.message || err);
    await mongoose.disconnect();
    process.exit(1);
  }
};

seedSuperAdmin();
