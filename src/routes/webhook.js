import { Router } from 'express';
import { asyncHandler } from '../middleware/error.js';
import { creditDeposit } from '../lib/wallet.js';
import { paystackSecretKey, verifyPaystackSignature, verifyTransaction } from '../lib/paystack.js';

const router = Router();

router.post('/', asyncHandler(async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const signature = String(req.get('x-paystack-signature') || '');
  const secret = paystackSecretKey();

  if (!secret || !verifyPaystackSignature(rawBody, signature, secret)) {
    return res.status(401).send('Invalid signature');
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).send('Bad JSON');
  }

  if (String(event?.event || '') === 'charge.success') {
    const reference = typeof event?.data?.reference === 'string' ? event.data.reference : '';
    if (reference) {
      const tx = await verifyTransaction(reference);
      const userId = String(tx?.metadata?.userId || '');
      if (
        tx?.reference === reference &&
        tx?.status === 'success' &&
        tx.metadata?.kind === 'deposit' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
      ) {
        const amount = Number(tx.amount) / 100;
        if (Number.isFinite(amount) && amount > 0) {
          await creditDeposit(userId, amount, reference, 'Paystack deposit');
        }
      }
    }
  }

  return res.status(200).send('OK');
}));

export default router;
