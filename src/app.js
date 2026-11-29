import 'dotenv/config';
import path from 'node:path';
import compression from 'compression';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { sql } from 'drizzle-orm';
import { db } from './db/index.js';
import { allowedRequestOrigins, requireSameOrigin } from './lib/auth.js';
import { assertCloudinaryConfigured } from './lib/cloudinary.js';
import { logError, requestLogger } from './lib/logger.js';
import { errorHandler } from './middleware/error.js';
import { apiRateLimiter, writeRateLimiter } from './middleware/rate-limit.js';
import { openApiSpec } from '../openapi/index.js';

import authRoutes from './routes/auth.js';
import catalogueRoutes from './routes/catalogue.js';
import dashboardRoutes from './routes/dashboard.js';
import supportRoutes from './routes/support.js';
import bookingRoutes from './routes/bookings.js';
import quoteRoutes from './routes/quotes.js';
import communityRoutes from './routes/community.js';
import socialRoutes from './routes/social.js';
import chatRoutes from './routes/chat.js';
import walletRoutes from './routes/wallet.js';
import profileRoutes from './routes/profile.js';
import verificationRoutes from './routes/verification.js';
import adminRoutes from './routes/admin.js';
import webhookRoutes from './routes/webhook.js';

const app = express();
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 0));
const defaultSecurityHeaders = helmet();
const docsSecurityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      scriptSrc: ["'self'", "'unsafe-inline'"],
    },
  },
});
if (process.env.NODE_ENV === 'production') assertCloudinaryConfigured();

const allowedOrigins = allowedRequestOrigins();

app.disable('x-powered-by');
app.use((req, res, next) => {
  const isSwaggerUi = req.path === '/api/docs' || req.path.startsWith('/api/docs/');
  return (isSwaggerUi ? docsSecurityHeaders : defaultSecurityHeaders)(req, res, next);
});
app.use(compression());
app.use('/api', requestLogger);
app.use('/api', apiRateLimiter);
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return writeRateLimiter(req, res, next);
  }
  return next();
});

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['X-Request-Id'],
  })
);
app.use(cookieParser());

// Raw body is required for Paystack signature verification.
app.use('/api/paystack/webhook', express.raw({ type: 'application/json' }), webhookRoutes);

app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  return requireSameOrigin(req, res, next);
});

app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: false, limit: '128kb' }));

app.use('/uploads', express.static(path.join(process.cwd(), 'uploads', 'public')));

app.get('/api/health', async (req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  } catch (error) {
    logError('health_check_failed', error, res.locals.requestId);
    res.status(500).json({ ok: false });
  }
});

app.get('/api/openapi.json', (req, res) => res.json(openApiSpec));
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

app.use('/api/auth', authRoutes);
app.use('/api', catalogueRoutes);
app.use('/api', dashboardRoutes);
app.use('/api', supportRoutes);
app.use('/api', bookingRoutes);
app.use('/api', quoteRoutes);
app.use('/api', communityRoutes);
app.use('/api', socialRoutes);
app.use('/api', chatRoutes);
app.use('/api', walletRoutes);
app.use('/api', profileRoutes);
app.use('/api', verificationRoutes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

export default app;
