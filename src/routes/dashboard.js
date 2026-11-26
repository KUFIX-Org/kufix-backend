import { Router } from 'express';
import { loadDashboardData } from '../lib/dashboard.js';
import { requireUser } from '../lib/auth.js';
import { asyncHandler } from '../middleware/error.js';

const router = Router();

router.get('/dashboard', requireUser(), asyncHandler(async (req, res) => {
  const data = await loadDashboardData(req.user);
  res.json(data);
}));

export default router;
