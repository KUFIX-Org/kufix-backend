import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, walletTransactions, wallets } from '../db/schema.js';
import { getUser, requireUser } from '../lib/auth.js';
import {
  activeEscrowsFor,
  approveWithdrawal,
  createWithdrawalRequest,
  creditDeposit,
  getOrCreateWallet,
  walletTransactionsFor,
} from '../lib/wallet.js';
import {
  generateReference,
  initializeDeposit,
  initializeDeposit as initializePaystackDeposit,
  isDevelopmentSimulationEnabled,
  isPaystackConfigured,
  PaystackError,
  paystackSecretKey,
  verifyPaystackSignature,
  verifyTransaction,
} from '../lib/paystack.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, val } from '../lib/http.js';

const router = Router();

function frontendUrl(path = '/dashboard') {
  const origin = String(process.env.FRONTEND_ORIGIN || 'http://localhost:5173').replace(/\/$/, '');
  return `${origin}${path}`;
}

function backendUrl(path) {
  const origin = String(process.env.BACKEND_ORIGIN || 'http://localhost:4000').replace(/\/$/, '');
  return `${origin}${path}`;
}

router.get('/wallet', requireUser(), asyncHandler(async (req, res) => {
  const wallet = await getOrCreateWallet(req.user.id);
  res.json({ wallet, balance: Number(wallet.balance) });
}));

router.get('/wallet/transactions', requireUser(), asyncHandler(async (req, res) => {
  const transactions = await walletTransactionsFor(req.user.id, 50);
  res.json({ transactions });
}));

router.get('/wallet/escrows', requireUser(), asyncHandler(async (req, res) => {
  const [provider] = req.user.role === 'provider'
    ? await db.select().from(providers).where(eq(providers.userId, req.user.id)).limit(1)
    : [null];
  const rows = await activeEscrowsFor(req.user.role, req.user.id, provider?.id);
  res.json({ escrows: rows });
}));

router.post('/wallet/deposit', requireUser(), asyncHandler(async (req, res) => {
  const amount = Number(req.body?.amount ?? req.body?.customAmount);
  assert(amount >= 500 && amount <= 10000000, 'Enter a deposit of at least ₦500');

  if (!isPaystackConfigured()) {
    if (!isDevelopmentSimulationEnabled()) {
      throw httpError(503, 'Deposits are unavailable until Paystack is configured');
    }
    await creditDeposit(req.user.id, amount, null, 'Development deposit simulation');
    return res.json({ ok: true, simulated: true, message: `Deposit of ₦${amount.toLocaleString('en-NG')} credited to your wallet.` });
  }

  const reference = generateReference('dep');
  const callbackUrl = backendUrl('/api/wallet/paystack/callback');
  try {
    const { authorizationUrl } = await initializeDeposit({
      email: req.user.email,
      amountKobo: Math.round(amount * 100),
      reference,
      callbackUrl,
      metadata: { userId: req.user.id, kind: 'deposit' },
    });
    return res.json({ ok: true, simulated: false, authorizationUrl, reference });
  } catch (error) {
    const message = error instanceof PaystackError ? error.message : 'Unable to start the payment';
    throw httpError(502, message);
  }
}));

// Browser-compatible Paystack entry point. Uses configured origins only, never the request origin.
router.get('/wallet/pay', asyncHandler(async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.redirect(frontendUrl('/login?error=Please%20sign%20in%20to%20deposit.'));

  const amount = Number(req.query.amount);
  if (!amount || amount < 500 || amount > 10000000) {
    return res.redirect(frontendUrl('/dashboard?tab=wallet&error=Enter%20a%20deposit%20of%20at%20least%20%E2%82%A6500.'));
  }
  if (!isPaystackConfigured()) {
    if (!isDevelopmentSimulationEnabled()) {
      return res.redirect(frontendUrl('/dashboard?tab=wallet&error=Deposits%20are%20unavailable%20until%20Paystack%20is%20configured.'));
    }
    await creditDeposit(user.id, amount, null, 'Development deposit simulation');
    return res.redirect(
      frontendUrl(`/dashboard?tab=wallet&success=${encodeURIComponent(`Deposit of ₦${amount.toLocaleString('en-NG')} credited to your wallet.`)}`)
    );
  }

  const reference = generateReference('dep');
  const callbackUrl = backendUrl('/api/wallet/paystack/callback');
  try {
    const { authorizationUrl } = await initializePaystackDeposit({
      email: user.email,
      amountKobo: Math.round(amount * 100),
      reference,
      callbackUrl,
      metadata: { userId: user.id, kind: 'deposit' },
    });
    return res.redirect(authorizationUrl);
  } catch (error) {
    const message = error instanceof PaystackError ? error.message : 'Unable to start the payment';
    return res.redirect(frontendUrl(`/dashboard?tab=wallet&error=${encodeURIComponent(message)}`));
  }
}));

router.get('/wallet/paystack/callback', asyncHandler(async (req, res) => {
  const reference = val(req.query.reference);
  const dashboard = (query) =>
    frontendUrl(`/dashboard?tab=wallet&${query}`);

  if (!reference) {
    return res.redirect(dashboard('error=' + encodeURIComponent('Payment could not be verified.')));
  }
  if (!isPaystackConfigured()) {
    return res.redirect(dashboard('error=' + encodeURIComponent('Paystack is not configured.')));
  }

  try {
    const tx = await verifyTransaction(reference);
    const userId = String(tx?.metadata?.userId || '');
    if (
      !tx || tx.reference !== reference || tx.status !== 'success' || tx.metadata?.kind !== 'deposit' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
    ) {
      return res.redirect(dashboard('error=' + encodeURIComponent('Payment was not completed or could not be matched.')));
    }
    const amount = Number(tx.amount) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.redirect(dashboard('error=' + encodeURIComponent('Payment amount could not be verified.')));
    }
    await creditDeposit(userId, amount, reference, 'Paystack deposit');
    return res.redirect(
      dashboard('success=' + encodeURIComponent(`Deposit of ₦${amount.toLocaleString('en-NG')} received.`))
    );
  } catch (error) {
    const message = error instanceof PaystackError ? error.message : 'Payment verification failed';
    return res.redirect(dashboard('error=' + encodeURIComponent(message)));
  }
}));

router.post('/wallet/withdrawals', requireUser(), asyncHandler(async (req, res) => {
  const amount = Number(req.body?.amount);
  const bankName = val(req.body?.bankName);
  const accountNumber = val(req.body?.accountNumber);
  assert(amount >= 1000, 'Minimum withdrawal is ₦1,000');
  assert(bankName && accountNumber, 'Enter your bank name and account number');

  const note = `Bank: ${bankName} · Acc: ${accountNumber}`;
  const result = await createWithdrawalRequest(req.user.id, amount, note, { bankName, accountNumber });
  assert(result.ok, result.reason || 'Unable to request withdrawal');
  res.json({ ok: true, message: 'Withdrawal request submitted. It will be processed once approved.' });
}));

export { paystackSecretKey, verifyPaystackSignature };
export default router;
