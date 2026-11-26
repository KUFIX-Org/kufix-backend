import { Router } from 'express';
import { creditDeposit } from '../lib/wallet.js';
import { paystackSecretKey, verifyPaystackSignature, verifyTransaction } from '../lib/paystack.js';

const router = Router();

router.post('/', (req, res) => {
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
    const reference = event?.data?.reference;
    const metadata = event?.data?.metadata;
    if (reference && metadata?.kind === 'deposit' && metadata?.userId) {
      // Verify server-to-server instead of trusting the webhook payload.
      verifyTransaction(reference)
        .then((tx) => {
          if (tx?.status === 'success') {
            return creditDeposit(metadata.userId, Number(tx.amount) / 100, reference, 'Paystack deposit');
          }
          return false;
        })
        .catch(() => false);
    }
  }

  // Always acknowledge quickly so Paystack does not retry indefinitely.
  return res.status(200).send('OK');
});

export default router;
