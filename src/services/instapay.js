// InstaPay by hand: the client sends money to the studio's InstaPay address
// and enters the transfer reference; nothing counts as paid until staff have
// seen the money arrive and confirmed it.
import crypto from 'node:crypto';
import { getSetting } from '../db/index.js';
import { redeemPromo } from './commerce.js';
import { rewardReferralIfEligible } from './growth.js';
import { fulfillCheckoutSession } from './stripe.js';
import { markWorkshopRegistration } from './workshops.js';
import { markAppointmentStatus } from './appointments.js';
import { activatePendingGiftCard } from './giftcards.js';

/** Short code a client's WhatsApp message carries, so staff can match it to the dashboard. */
export const paymentCode = (t) => `YO-${t.id}`;

/** Digits only with country code, as wa.me needs. Egyptian mobiles may be typed as 01... Returns null if unusable. */
export function whatsappNumber(raw) {
  let d = String(raw || '').replace(/[\s()+.-]/g, '').replace(/^00/, '');
  if (/^01\d{9}$/.test(d)) d = `2${d}`;
  return /^[1-9]\d{9,14}$/.test(d) ? d : null;
}

export const instapayEnabled = (db) => Boolean(getSetting(db, 'instapay_address', ''));

/** One transfer per booking, registration, appointment or card. Purchases of a pass get a new one each time. */
export function createTransfer(db, { kind, refId, email, label, amountCents, metadata = {} }) {
  if (!instapayEnabled(db) || !(amountCents > 0)) return null;
  if (kind !== 'pack' && kind !== 'membership') {
    const existing = db.prepare('SELECT * FROM transfers WHERE kind = ? AND ref_id = ? ORDER BY id DESC').get(kind, refId);
    if (existing) return existing;
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO transfers (token, kind, ref_id, email, label, amount_cents, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(token, kind, refId, email, label, amountCents, JSON.stringify(metadata));
  return db.prepare('SELECT * FROM transfers WHERE id = ?').get(lastInsertRowid);
}

/** What the transfer is for, as it stands now: 'due', 'paid' or 'gone', and the amount owed. */
export function transferState(db, t) {
  const by = {
    drop_in: () => {
      const p = db.prepare('SELECT status, amount_cents FROM payments WHERE booking_id = ? ORDER BY id DESC').get(t.ref_id);
      return p && [p.status === 'paid' ? 'paid' : 'due', p.amount_cents];
    },
    workshop: () => {
      const r = db.prepare('SELECT status, payment_status, amount_cents FROM workshop_registrations WHERE id = ?').get(t.ref_id);
      return r && r.status !== 'cancelled' && [r.payment_status === 'pending' ? 'due' : 'paid', r.amount_cents];
    },
    appointment: () => {
      const a = db.prepare('SELECT status, payment_status, amount_cents FROM appointments WHERE id = ?').get(t.ref_id);
      return a && a.status !== 'cancelled' && [a.payment_status === 'pending' ? 'due' : 'paid', a.amount_cents];
    },
    gift_card: () => {
      const g = db.prepare('SELECT status, initial_cents FROM gift_cards WHERE id = ?').get(t.ref_id);
      return g && g.status !== 'void' && [g.status === 'pending' ? 'due' : 'paid', g.initial_cents];
    },
  }[t.kind];
  if (!by) return { state: t.status === 'confirmed' ? 'paid' : 'due', amountCents: t.amount_cents };
  const found = by();
  return found ? { state: found[0], amountCents: found[1] } : { state: 'gone', amountCents: t.amount_cents };
}

export function submitTransfer(db, t, reference) {
  return db.prepare(
    "UPDATE transfers SET status = 'submitted', reference = ?, submitted_at = ? WHERE id = ? AND status != 'confirmed'"
  ).run(reference, new Date().toISOString(), t.id).changes === 1;
}

export function submittedTransfers(db) {
  return db.prepare("SELECT * FROM transfers WHERE status = 'submitted' ORDER BY submitted_at").all()
    .map((t) => ({ ...t, ...transferState(db, t) }));
}

function resolve(db, id, status) {
  db.prepare('UPDATE transfers SET status = ?, resolved_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
}

export const rejectTransfer = (db, t) => resolve(db, t.id, 'rejected');

/** Staff saw the money: settle whatever it was for. Returns { ok, reason?, card? }. */
export function confirmTransfer(db, id) {
  return db.transaction(() => {
    const t = db.prepare("SELECT * FROM transfers WHERE id = ? AND status = 'submitted'").get(id);
    if (!t) return { ok: false, reason: 'already_handled' };
    const { state } = transferState(db, t);
    if (state !== 'due') return { ok: false, reason: state };
    let card = null;
    if (t.kind === 'drop_in') {
      const p = db.prepare("SELECT * FROM payments WHERE booking_id = ? AND status = 'pending' ORDER BY id DESC").get(t.ref_id);
      db.prepare("UPDATE payments SET status = 'paid', method = 'fps' WHERE id = ?").run(p.id);
      if (p.promo_code_id) redeemPromo(db, p.promo_code_id);
      if (p.client_id) rewardReferralIfEligible(db, p.client_id);
    } else if (t.kind === 'workshop') {
      markWorkshopRegistration(db, t.ref_id, { paymentStatus: 'paid' });
    } else if (t.kind === 'appointment') {
      markAppointmentStatus(db, t.ref_id, { paymentStatus: 'paid' });
    } else if (t.kind === 'gift_card') {
      card = activatePendingGiftCard(db, t.ref_id).card;
    } else {
      // Passes and memberships are issued exactly as an online checkout issues
      // them; only the payment method differs.
      const sessionId = `instapay:${t.id}`;
      const idKey = t.kind === 'pack' ? 'pack_product_id' : 'plan_id';
      const { blend, ...meta } = JSON.parse(t.metadata);
      const issue = (id, amount, metadata) => {
        const out = fulfillCheckoutSession(db, {
          id, customer_email: t.email, amount_total: amount, payment_status: 'paid',
          metadata: { ...metadata, kind: t.kind, client_email: t.email },
        });
        db.prepare("UPDATE payments SET method = 'fps', stripe_session_id = NULL WHERE stripe_session_id = ?").run(id);
        return out;
      };
      const done = issue(sessionId, t.amount_cents - (blend ? blend.amount_cents : 0), { ...meta, [idKey]: String(t.ref_id) });
      if (blend) {
        issue(`${sessionId}:2`, blend.amount_cents, { pack_product_id: String(blend.pack_product_id), discount_cents: blend.discount_cents });
      }
      if (!done.fulfilled) {
        resolve(db, t.id, 'confirmed');
        return { ok: false, reason: done.reason, transfer: t };
      }
    }
    resolve(db, t.id, 'confirmed');
    return { ok: true, transfer: t, card };
  })();
}
