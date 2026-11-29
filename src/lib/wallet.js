import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bankAccounts, bookings, providers, users, walletTransactions, wallets } from '../db/schema.js';
import { paginate } from './http.js';
import {
  createTransferRecipient,
  generateReference,
  initiateTransfer,
  isDevelopmentSimulationEnabled,
  isPaystackConfigured,
  listNigerianBanks,
  resolveAccountNumber,
  verifyTransfer,
} from './paystack.js';

export function formatNaira(value) {
  const amount = Number(value ?? 0);
  return `₦${amount.toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;
}

export async function getOrCreateWallet(userId) {
  const [existing] = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  if (existing) return existing;
  await db.insert(wallets).values({ userId, balance: '0' }).onConflictDoNothing({ target: wallets.userId });
  const [wallet] = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return wallet;
}

export async function walletTransactionsFor(userId, pagination) {
  return paginate(
    db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.userId, userId))
      .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id)),
    pagination
  );
}

export async function creditDeposit(userId, amount, externalReference, note) {
  let credited = false;
  await db.transaction(async (tx) => {
    const insert = tx.insert(walletTransactions).values({
      userId,
      type: 'deposit',
      amount: String(amount),
      status: 'completed',
      note,
      externalReference: externalReference || undefined,
    });
    const [created] = externalReference
      ? await insert
        .onConflictDoNothing({ target: walletTransactions.externalReference })
        .returning({ id: walletTransactions.id })
      : await insert.returning({ id: walletTransactions.id });
    if (!created) return;

    await tx
      .insert(wallets)
      .values({ userId, balance: '0' })
      .onConflictDoNothing({ target: wallets.userId });
    await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} + ${amount}`, updatedAt: new Date() })
      .where(eq(wallets.userId, userId));
    credited = true;
  });
  return credited;
}

export async function holdBookingEscrow(bookingId, customerId, amount) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: bookings.id, paymentStatus: bookings.paymentStatus })
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.customerId, customerId)))
      .for('update')
      .limit(1);
    if (!current || current.paymentStatus !== 'Unpaid') {
      return { ok: false, reason: 'This booking has already been paid.' };
    }

    const [debited] = await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} - ${amount}`, updatedAt: new Date() })
      .where(and(eq(wallets.userId, customerId), gte(wallets.balance, String(amount))))
      .returning({ id: wallets.id });
    if (!debited) {
      return { ok: false, reason: 'Insufficient wallet balance. Deposit first.' };
    }

    await tx
      .update(bookings)
      .set({ paymentStatus: 'Held', escrowHeldAt: new Date() })
      .where(eq(bookings.id, bookingId));
    await tx.insert(walletTransactions).values({
      userId: customerId,
      type: 'escrow_hold',
      amount: String(amount),
      status: 'completed',
      bookingId,
      note: 'Escrow hold for a booking',
    });
    return { ok: true };
  });
}

export async function releaseEscrow(bookingId) {
  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .for('update')
      .limit(1);
    if (!booking || booking.paymentStatus !== 'Held' || !booking.price) return null;
    const amount = Number(booking.price);
    const [provider] = await tx.select().from(providers).where(eq(providers.id, booking.providerId)).limit(1);
    if (!provider?.userId) return null;
    await tx
      .insert(wallets)
      .values({ userId: provider.userId, balance: '0' })
      .onConflictDoNothing({ target: wallets.userId });
    await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} + ${amount}`, updatedAt: new Date() })
      .where(eq(wallets.userId, provider.userId));
    await tx.insert(walletTransactions).values({
      userId: provider.userId,
      type: 'escrow_release',
      amount: String(amount),
      status: 'completed',
      bookingId,
      note: `Payment for: ${booking.service}`,
    });
    await tx
      .update(bookings)
      .set({ paymentStatus: 'Released', providerConfirmed: true, customerConfirmed: true })
      .where(eq(bookings.id, bookingId));
    return booking;
  });
}

export async function refundEscrow(bookingId) {
  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .for('update')
      .limit(1);
    if (!booking || booking.paymentStatus !== 'Held' || !booking.price) return null;
    const amount = Number(booking.price);
    await tx
      .insert(wallets)
      .values({ userId: booking.customerId, balance: '0' })
      .onConflictDoNothing({ target: wallets.userId });
    await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} + ${amount}`, updatedAt: new Date() })
      .where(eq(wallets.userId, booking.customerId));
    await tx.insert(walletTransactions).values({
      userId: booking.customerId,
      type: 'refund',
      amount: String(amount),
      status: 'completed',
      bookingId,
      note: `Refund for: ${booking.service}`,
    });
    await tx.update(bookings).set({ paymentStatus: 'Refunded' }).where(eq(bookings.id, bookingId));
    return booking;
  });
}

export async function pendingWithdrawalsFor(pagination) {
  return paginate(
    db
      .select({
        transaction: walletTransactions,
        user: { id: users.id, name: users.name, email: users.email },
      })
      .from(walletTransactions)
      .innerJoin(users, eq(users.id, walletTransactions.userId))
      .where(and(
        eq(walletTransactions.type, 'withdrawal'),
        inArray(walletTransactions.status, ['pending', 'sending'])
      ))
      .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id)),
    pagination
  );
}

async function settleSendingWithdrawal(transactionId, reference, status) {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(walletTransactions)
      .set({ status })
      .where(and(
        eq(walletTransactions.id, transactionId),
        eq(walletTransactions.type, 'withdrawal'),
        eq(walletTransactions.status, 'sending'),
        eq(walletTransactions.externalReference, reference)
      ))
      .returning({ userId: walletTransactions.userId, amount: walletTransactions.amount });
    if (!updated) return false;
    if (status === 'failed') {
      await tx
        .update(wallets)
        .set({ balance: sql`${wallets.balance} + ${updated.amount}`, updatedAt: new Date() })
        .where(eq(wallets.userId, updated.userId));
    }
    return true;
  });
}

export async function createWithdrawalRequest(userId, amount, note, bank) {
  const wallet = await getOrCreateWallet(userId);
  const balance = Number(wallet.balance);
  if (amount < 1000) return { ok: false, reason: 'Minimum withdrawal is ₦1,000.' };
  if (amount > balance) return { ok: false, reason: 'Withdrawal exceeds your available wallet balance.' };

  let bankCode = '';
  if (isPaystackConfigured() && bank?.bankName) {
    try {
      const banks = await listNigerianBanks();
      const match = banks.find((b) => String(b.name).toLowerCase() === String(bank.bankName).trim().toLowerCase());
      if (!match) {
        return { ok: false, reason: 'Bank not recognised by Paystack. Use the exact name shown on your statement.' };
      }
      bankCode = match.code;
    } catch {
      return { ok: false, reason: 'Could not load the bank list from Paystack. Please try again.' };
    }
  }

  const debited = await db.transaction(async (tx) => {
    const [updatedWallet] = await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} - ${amount}`, updatedAt: new Date() })
      .where(and(eq(wallets.id, wallet.id), gte(wallets.balance, String(amount))))
      .returning({ id: wallets.id });
    if (!updatedWallet) return false;
    await tx.insert(walletTransactions).values({ userId, type: 'withdrawal', amount: String(amount), status: 'pending', note });
    if (bank) {
      const [existing] = await tx.select().from(bankAccounts).where(eq(bankAccounts.userId, userId)).limit(1);
      if (existing) {
        await tx
          .update(bankAccounts)
          .set({
            bankName: bank.bankName,
            accountNumber: bank.accountNumber,
            bankCode: bankCode || existing.bankCode,
            updatedAt: new Date(),
          })
          .where(eq(bankAccounts.id, existing.id));
      } else {
        await tx.insert(bankAccounts).values({
          userId,
          bankName: bank.bankName,
          accountNumber: bank.accountNumber,
          bankCode,
        });
      }
    }
    return true;
  });
  if (!debited) return { ok: false, reason: 'Withdrawal exceeds your available wallet balance.' };
  return { ok: true };
}

export async function approveWithdrawal(transactionId) {
  const [tx] = await db
    .select()
    .from(walletTransactions)
    .where(eq(walletTransactions.id, transactionId))
    .limit(1);
  if (!tx || tx.type !== 'withdrawal' || tx.status !== 'pending') {
    return { ok: false, message: 'Withdrawal could not be approved.' };
  }

  if (!isPaystackConfigured()) {
    if (!isDevelopmentSimulationEnabled()) {
      return { ok: false, message: 'Paystack is not configured; withdrawals cannot be paid.' };
    }
    const [approved] = await db
      .update(walletTransactions)
      .set({ status: 'approved' })
      .where(and(
        eq(walletTransactions.id, transactionId),
        eq(walletTransactions.type, 'withdrawal'),
        eq(walletTransactions.status, 'pending')
      ))
      .returning({ id: walletTransactions.id });
    if (!approved) return { ok: false, message: 'Withdrawal could not be approved.' };
    return { ok: true, message: 'Withdrawal approved. Funds released.' };
  }

  const [bank] = await db.select().from(bankAccounts).where(eq(bankAccounts.userId, tx.userId)).limit(1);
  if (!bank || !bank.bankCode) {
    return { ok: false, message: 'No bank account on file for this user. Ask them to add bank details and retry.' };
  }

  try {
    const resolved = await resolveAccountNumber(bank.accountNumber, bank.bankCode);
    if (!resolved?.account_name) {
      return { ok: false, message: 'Could not verify the bank account — the account number or bank code may be wrong.' };
    }
  } catch {
    return { ok: false, message: 'Bank account could not be verified with Paystack. Fix the account details and retry.' };
  }

  let recipientCode = bank.paystackRecipientCode;
  if (!recipientCode) {
    try {
      const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, tx.userId)).limit(1);
      recipientCode = await createTransferRecipient({
        name: owner?.name || 'KUFIX user',
        accountNumber: bank.accountNumber,
        bankCode: bank.bankCode,
        description: 'KUFIX withdrawal',
      });
    } catch {
      return { ok: false, message: 'Paystack could not prepare the payout recipient. Please retry.' };
    }
  }

  if (!bank.paystackRecipientCode) {
    await db
      .update(bankAccounts)
      .set({ paystackRecipientCode: recipientCode })
      .where(eq(bankAccounts.id, bank.id));
  }

  const reference = generateReference('withdraw');
  const [reserved] = await db
    .update(walletTransactions)
    .set({
      status: 'sending',
      externalReference: reference,
      note: `${tx.note || ''} · Sending to ${bank.bankName} ${bank.accountNumber}`,
    })
    .where(and(
      eq(walletTransactions.id, transactionId),
      eq(walletTransactions.type, 'withdrawal'),
      eq(walletTransactions.status, 'pending')
    ))
    .returning({ id: walletTransactions.id });
  if (!reserved) return { ok: false, message: 'Withdrawal is already being processed.' };

  let transfer;
  try {
    transfer = await initiateTransfer({
      recipientCode,
      amountKobo: Math.round(Number(tx.amount) * 100),
      reference,
      reason: 'KUFIX wallet withdrawal',
    });
  } catch {
    return {
      ok: false,
      message: 'Payout status could not be confirmed. The withdrawal is held for reconciliation; do not retry it.',
    };
  }

  const transferStatus = String(transfer?.status || '').toLowerCase();
  if (['failed', 'reversed'].includes(transferStatus)) {
    const settled = await settleSendingWithdrawal(transactionId, reference, 'failed');
    return {
      ok: false,
      message: settled
        ? 'Paystack rejected the payout. Funds were restored to the user.'
        : 'Withdrawal status has already changed; check the current status before taking action.',
    };
  }

  if (['success', 'otp', 'pending'].includes(transferStatus)) {
    if (transferStatus === 'success') {
      await settleSendingWithdrawal(transactionId, reference, 'approved');
    }
    return { ok: true, message: 'Withdrawal initiated — funds are on the way.' };
  }

  return {
    ok: false,
    message: 'Paystack returned an unrecognized payout status. The withdrawal is held for reconciliation.',
  };
}

export async function reconcileWithdrawal(transactionId) {
  const [tx] = await db
    .select()
    .from(walletTransactions)
    .where(and(
      eq(walletTransactions.id, transactionId),
      eq(walletTransactions.type, 'withdrawal'),
      eq(walletTransactions.status, 'sending')
    ))
    .limit(1);
  if (!tx?.externalReference) {
    return { ok: false, message: 'No payout is awaiting reconciliation.' };
  }

  let transfer;
  try {
    transfer = await verifyTransfer(tx.externalReference);
  } catch {
    return { ok: false, message: 'Paystack could not confirm the payout status. Please retry reconciliation.' };
  }
  if (transfer?.reference !== tx.externalReference) {
    return { ok: false, message: 'Paystack returned a different payout reference; manual review is required.' };
  }

  const status = String(transfer?.status || '').toLowerCase();
  if (status === 'success') {
    const settled = await settleSendingWithdrawal(transactionId, tx.externalReference, 'approved');
    return {
      ok: settled,
      message: settled ? 'Payout confirmed.' : 'Withdrawal status has already changed.',
    };
  }
  if (['failed', 'reversed'].includes(status)) {
    const settled = await settleSendingWithdrawal(transactionId, tx.externalReference, 'failed');
    return {
      ok: settled,
      message: settled ? 'Payout failed; funds were restored.' : 'Withdrawal status has already changed.',
    };
  }
  return { ok: false, message: 'Payout is still processing at Paystack.' };
}

export async function rejectWithdrawal(transactionId) {
  let didReject = false;
  await db.transaction(async (inner) => {
    const [rejectedTx] = await inner
      .update(walletTransactions)
      .set({ status: 'rejected' })
      .where(and(
        eq(walletTransactions.id, transactionId),
        eq(walletTransactions.type, 'withdrawal'),
        eq(walletTransactions.status, 'pending')
      ))
      .returning({ userId: walletTransactions.userId, amount: walletTransactions.amount });
    if (!rejectedTx) return;
    didReject = true;
    await inner
      .update(wallets)
      .set({ balance: sql`${wallets.balance} + ${rejectedTx.amount}`, updatedAt: new Date() })
      .where(eq(wallets.userId, rejectedTx.userId));
  });
  return didReject;
}

export async function activeEscrowsFor(role, userId, providerId, pagination) {
  const conditions = [eq(bookings.paymentStatus, 'Held')];
  if (role === 'provider') {
    if (!providerId) return { items: [], pagination: { page: pagination.page, limit: pagination.limit, hasNextPage: false } };
    conditions.push(eq(bookings.providerId, providerId));
  } else if (role === 'customer') {
    conditions.push(eq(bookings.customerId, userId));
  }
  return paginate(
    db
      .select()
      .from(bookings)
      .where(and(...conditions))
      .orderBy(desc(bookings.createdAt), desc(bookings.id)),
    pagination
  );
}
