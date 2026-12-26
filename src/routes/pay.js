import { Router } from 'express';
import { audit, getSetting } from '../db/index.js';
import { instapayEnabled, submitTransfer, transferState } from '../services/instapay.js';

export default function payRoutes(services) {
  const { db } = services;
  const r = Router();

  const load = (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
    const t = db.prepare('SELECT * FROM transfers WHERE token = ?').get(req.params.token);
    if (!t || !instapayEnabled(db)) {
      res.status(404).render('error', { title: 'Not found', message: 'Payment not found.' });
      return null;
    }
    return t;
  };
  const show = (res, t, error = null, status = 200) => res.status(status).render('public/pay', {
    title: 'Pay with InstaPay', t, ...transferState(db, t), error,
    address: getSetting(db, 'instapay_address', ''), link: getSetting(db, 'instapay_link', ''),
  });

  r.get('/:token', (req, res) => {
    const t = load(req, res);
    if (t) show(res, t);
  });

  r.post('/:token', (req, res) => {
    const t = load(req, res);
    if (!t) return;
    const reference = String(req.body.reference || '').trim().slice(0, 80);
    if (reference.length < 4) return show(res, t, 'Please enter the reference number from your InstaPay receipt.', 400);
    if (transferState(db, t).state === 'due' && submitTransfer(db, t, reference)) {
      audit(db, t.email, 'instapay_submit', `transfer:${t.id}`);
    }
    res.redirect(303, `/pay/${t.token}`);
  });

  return r;
}
