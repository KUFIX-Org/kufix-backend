import crypto from 'node:crypto';

const BASE_URL = process.env.PAYSTACK_API_BASE_URL || 'https://api.paystack.co';

export function paystackSecretKey() {
  const key = String(process.env.PAYSTACK_SECRET_KEY || '').trim();
  return key || null;
}

export function isPaystackConfigured() {
  return Boolean(paystackSecretKey());
}

export function isDevelopmentSimulationEnabled() {
  return process.env.NODE_ENV === 'development';
}

export class PaystackError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'PaystackError';
    this.status = status;
    this.body = body;
  }
}

async function request(path, options = {}, timeoutMs = 20000) {
  const key = paystackSecretKey();
  if (!key) throw new PaystackError('Paystack is not configured');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!response.ok) {
      throw new PaystackError(data?.message || `Paystack error ${response.status}`, response.status, data);
    }
    if (data && data.status === false) {
      throw new PaystackError(data.message || 'Paystack rejected the request', response.status, data);
    }
    return data?.data;
  } catch (error) {
    if (error instanceof PaystackError) throw error;
    throw new PaystackError(error instanceof Error ? error.message : 'Paystack request failed');
  } finally {
    clearTimeout(timer);
  }
}

export function generateReference(kind) {
  return `kufix_${kind}_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

export async function initializeDeposit({ email, amountKobo, reference, callbackUrl, metadata }) {
  const data = await request('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount: amountKobo,
      reference,
      callback_url: callbackUrl,
      metadata,
    }),
  });
  if (!data?.authorization_url) throw new PaystackError('Paystack did not return a checkout URL');
  return { authorizationUrl: data.authorization_url, reference: data.reference || reference };
}

export async function verifyTransaction(reference) {
  const data = await request(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (!data) throw new PaystackError('Paystack returned no transaction');
  return data;
}

export async function listNigerianBanks() {
  const data = await request('/bank?country=nigeria');
  return Array.isArray(data) ? data : [];
}

export async function resolveAccountNumber(accountNumber, bankCode) {
  return request(
    `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`
  );
}

export async function createTransferRecipient({ name, accountNumber, bankCode, currency, description }) {
  const data = await request('/transferrecipient', {
    method: 'POST',
    body: JSON.stringify({
      type: 'nuban',
      name,
      account_number: accountNumber,
      bank_code: bankCode,
      currency: currency || 'NGN',
      description,
    }),
  });
  if (!data?.recipient_code) throw new PaystackError('Paystack did not return a recipient code');
  return data.recipient_code;
}

export async function initiateTransfer({ recipientCode, amountKobo, reference, reason }) {
  return request('/transfer', {
    method: 'POST',
    body: JSON.stringify({
      source: 'balance',
      amount: amountKobo,
      currency: 'NGN',
      recipient: recipientCode,
      reference,
      reason: reason || 'KUFIX withdrawal',
    }),
  });
}

export async function verifyTransfer(reference) {
  return request(`/transfer/verify/${encodeURIComponent(reference)}`);
}

export function isSuccessfulTransfer(status) {
  return String(status || '').toLowerCase() === 'success';
}

export function isFailedTransfer(status) {
  return ['failed', 'reversed'].includes(String(status || '').toLowerCase());
}

export function verifyPaystackSignature(rawBody, signature, secretKey) {
  if (!signature || !secretKey) return false;
  const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
