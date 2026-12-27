import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import authRoutes from './routes/auth';
import orderRoutes from './routes/orders';
import trackingRoutes from './routes/tracking';
import customerRoutes from './routes/customers';
import websiteContentRoutes from './routes/websiteContent';
import linkRequestRoutes from './routes/linkRequests';
import settingsRoutes from './routes/settings';
import membersRoutes from './routes/members';
import memberOrdersRoutes from './routes/memberOrders';
import memberChatRoutes from './routes/memberChat';
import staffRoutes from './routes/staff';
import dataExportRoutes from './routes/dataExport';
import invoiceRoutes from './routes/invoices';
import whatsappRoutes from './routes/whatsapp';
import { adminOnly } from './middleware/auth';

dotenv.config();

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Production never runs with a missing or publicly known JWT secret (anyone could forge admin tokens)
if (IS_PRODUCTION && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'supersecretjwtkey')) {
  console.error('FATAL: JWT_SECRET is missing or uses the default value. Set a strong JWT_SECRET in .env.');
  process.exit(1);
}

const app = express();
app.use(cors());
app.use(
  express.json({
    limit: '25mb',
    verify: (req: any, _res, buf) => {
      // Preserve raw request body for cryptographic Meta WhatsApp webhook HMAC verification
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// In production, refuse API requests while MongoDB is disconnected instead of letting the
// routes fall back to the in-memory demo store (fake data, and writes that would be lost).
app.use('/api', (req, res, next) => {
  if (IS_PRODUCTION && mongoose.connection.readyState !== 1 && req.path !== '/health') {
    return res.status(503).json({ message: 'Service temporarily unavailable. Please try again in a moment.' });
  }
  next();
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/tracking', trackingRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/website-content', websiteContentRoutes);
app.use('/api/link-requests', linkRequestRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/members', membersRoutes);
app.use('/api/member-orders', memberOrdersRoutes);
app.use('/api/member-chat', memberChatRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/admin/export', dataExportRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// Root health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'Order Center API', timestamp: new Date() });
});

// Builds the backup from the real database. Demo data from the memory store is only used in
// local development without Mongo, never in production (where a missing DB is an error).
const buildBackup = async () => {
  let orders: any[] = [];
  let customers: any[] = [];
  let websiteContent: any = null;
  // User accounts WITHOUT secrets: password hashes and reset codes never go into a backup file
  let users: any[] = [];
  let websiteContentHistory: any[] = [];
  let settings: any = null;

  if (mongoose.connection.readyState === 1) {
    const Order = (await import('./models/Order')).default;
    const Customer = (await import('./models/Customer')).default;
    const WebsiteContent = (await import('./models/WebsiteContent')).default;
    const WebsiteContentHistory = (await import('./models/WebsiteContentHistory')).default;
    const User = (await import('./models/User')).default;
    orders = await Order.find().lean();
    customers = await Customer.find().lean();
    websiteContent = await WebsiteContent.findOne({ contentKey: 'main_website_content' }).lean();
    users = await User.find().select('-password -savedPasswordEnc -resetPasswordCode -resetPasswordExpires').lean();
    websiteContentHistory = await WebsiteContentHistory.find().sort({ createdAt: -1 }).lean();
    const Settings = (await import('./models/Settings')).default;
    settings = await Settings.findOne({ key: 'main' }).lean();
  } else if (IS_PRODUCTION) {
    throw new Error('Database is not connected');
  } else {
    const { memoryStore } = await import('./memoryStore');
    orders = memoryStore.getAllOrders();
    customers = memoryStore.getAllCustomers();
    websiteContent = memoryStore.getWebsiteContent();
  }
  // Belt and braces: strip secret fields again whatever the source was
  users = users.map(({ password, savedPasswordEnc, resetPasswordCode, resetPasswordExpires, ...safe }: any) => safe);
  customers = customers.map(({ accountPassword, ...safe }: any) => safe);

  return {
    version: '1.0.0',
    system: 'Order Center Platform',
    exportedAt: new Date().toISOString(),
    ordersCount: orders.length,
    customersCount: customers.length,
    usersCount: users.length,
    orders,
    customers,
    users,
    websiteContent,
    websiteContentHistory,
    settings
  };
};

// Full System Backup Endpoint (admin only: contains every customer's personal data)
app.get('/api/backup', adminOnly, async (req, res) => {
  try {
    const backup = await buildBackup();
    res.json({
      message: 'Backup generated successfully',
      backup
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to create backup: ' + err.message });
  }
});

// Direct Download Attachment (admin only)
app.get('/api/backup/download', adminOnly, async (req, res) => {
  try {
    const backup = await buildBackup();

    const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `ordercenter_backup_${dateStr}.json`;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(JSON.stringify(backup, null, 2));
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to download backup: ' + err.message });
  }
});

// Configure Mongoose for immediate fallback when DB is offline
mongoose.set('bufferCommands', false);

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/global-order';

import { migrateAllOrderStatuses } from './migrateStatuses';
import { resumeLinkedWhatsAppIfSaved } from './services/whatsappWebService';

const startServer = () => {
  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`Order Center Backend API running on http://localhost:${PORT}`);
    resumeLinkedWhatsAppIfSaved();
  });
};

if (IS_PRODUCTION) {
  // Production never runs on the in-memory demo store: it would show demo orders and silently
  // lose every write. Wait for MongoDB before accepting requests; if it cannot be reached, exit
  // so Docker restarts the container instead of serving fake data.
  mongoose.connect(MONGO_URI, {
    serverSelectionTimeoutMS: 30000,
    connectTimeoutMS: 30000,
  })
    .then(async () => {
      console.log('Successfully connected to MongoDB database.');
      await migrateAllOrderStatuses();
      startServer();
    })
    .catch(err => {
      console.error('MongoDB connection failed, exiting so the container restarts:', err?.message || err);
      process.exit(1);
    });
} else {
  // Local development: fall back to the in-memory store when Mongo is not running
  mongoose.connect(MONGO_URI, {
    serverSelectionTimeoutMS: 1000,
    connectTimeoutMS: 1000,
  })
    .then(async () => {
      console.log('Successfully connected to MongoDB database.');
      await migrateAllOrderStatuses();
    })
    .catch(async err => {
      console.warn('MongoDB connection pending or offline. Instant in-memory fallback active.');
      await migrateAllOrderStatuses();
    });
  startServer();
}
