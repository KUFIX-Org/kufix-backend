import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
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
  isDevelopmentSimulationEnabled,
  isPaystackConfigured,
  PaystackError,
  paystackSecretKey,
  verifyPaystackSignature,
  verifyTransaction,
} from '../lib/paystack.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, parsePagination, val } from '../lib/http.js';

const router = Router();

function frontendUrl(path = '/dashboard') {
  const origin = String(process.env.FRONTEND_ORIGIN || 'http://localhost:5173').replace(/\/$/, '');
  return `${origin}${path}`;
}

function backendUrl(path) {
  const origin = String(process.env.BACKEND_ORIGIN || 'http://localhost:4000').replace(/\/$/, '');
  return `${origin}${path}`;
}

function hasAtMostTwoDecimalPlaces(amount) {
  return Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7;
}

router.get('/wallet', requireUser(), asyncHandler(async (req, res) => {
  const wallet = await getOrCreateWallet(req.user.id);
  res.json({ wallet, balance: Number(wallet.balance) });
}));

router.get('/wallet/transactions', requireUser(), asyncHandler(async (req, res) => {
  const result = await walletTransactionsFor(
    req.user.id,
    parsePagination(req.query, { defaultLimit: 50 })
  );
  res.json({ transactions: result.items, pagination: result.pagination });
}));

router.get('/wallet/escrows', requireUser(), asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query, { defaultLimit: 50 });
  const [provider] = req.user.role === 'provider'
    ? await db.select().from(providers).where(eq(providers.userId, req.user.id)).limit(1)
    : [null];
  const result = await activeEscrowsFor(req.user.role, req.user.id, provider?.id, pagination);
  res.json({ escrows: result.items, pagination: result.pagination });
}));

router.post('/wallet/deposit', requireUser(), asyncHandler(async (req, res) => {
  const amount = Number(req.body?.amount ?? req.body?.customAmount);
  assert(
    Number.isFinite(amount) &&
      amount >= 500 &&
      amount <= 10000000 &&
      hasAtMostTwoDecimalPlaces(amount),
    'Enter a deposit between ₦500 and ₦10,000,000 with no more than two decimal places'
  );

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
    const amountKobo = Number(tx.amount);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0 || tx.currency !== 'NGN') {
      return res.redirect(dashboard('error=' + encodeURIComponent('Payment amount could not be verified.')));
    }
    const amount = amountKobo / 100;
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
  assert(
    Number.isFinite(amount) &&
      amount >= 1000 &&
      amount <= 9999999999.99 &&
      hasAtMostTwoDecimalPlaces(amount),
    'Withdrawal must be between ₦1,000 and ₦9,999,999,999.99 with no more than two decimal places'
  );
  assert(
    bankName && bankName.length <= 100 && /^\d{10}$/.test(accountNumber),
    'Enter a valid bank name and 10-digit account number'
  );

  const note = `Bank: ${bankName} · Acc: ${accountNumber}`;
  const result = await createWithdrawalRequest(req.user.id, amount, note, { bankName, accountNumber });
  assert(result.ok, result.reason || 'Unable to request withdrawal');
  res.json({ ok: true, message: 'Withdrawal request submitted. It will be processed once approved.' });
}));

export { paystackSecretKey, verifyPaystackSignature };
export default router;
