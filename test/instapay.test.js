import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createUser } from '../src/services/auth.js';
import { cancelBooking } from '../src/services/booking.js';
import { testDb, makeClassType, makeInstance, csrfToken } from './helpers.js';

const INSTAPAY = { currency: 'EGP', instapay_address: 'studio@instapay' };
function make(settings = INSTAPAY) {
  const db = testDb(settings);
  createUser(db, { email: 'o@t.test', password: 'password123', role: 'owner' });
  const sent = [];
  const app = createApp({ db, env: {}, mailer: { smtpConfigured: true, send: async (m) => { sent.push(m); } } });
  return { db, app, sent };
}
async function admin(app) {
  const a = request.agent(app);
  const _csrf = await csrfToken(a, '/admin/login');
  await a.post('/admin/login').type('form').send({ email: 'o@t.test', password: 'password123', _csrf });
  return { a, post: async (url, body = {}) => {
    const token = await csrfToken(a, '/admin/settings');
    return a.post(url).type('form').send({ ...body, _csrf: token });
  } };
}
const visitor = (app) => {
  const a = request.agent(app);
  return { a, post: async (from, url, body = {}) => {
    const token = await csrfToken(a, from);
    return a.post(url).type('form').send({ ...body, _csrf: token });
  } };
};
const transfer = (db) => db.prepare('SELECT * FROM transfers ORDER BY id DESC').get();
async function bookClass(ctx) {
  const inst = makeInstance(ctx.db, makeClassType(ctx.db));
  const v = visitor(ctx.app);
  const res = await v.post(`/class/${inst}`, `/class/${inst}/book`, { name: 'A', email: 'a@t.test', waiver_agree: '1' });
  return { v, res, t: transfer(ctx.db) };
}

test('a class booked by InstaPay is paid only once staff confirm the reference', async () => {
  const ctx = make();
  const { v, res, t } = await bookClass(ctx);
  const url = `/pay/${t.token}`;
  assert.match(res.text, new RegExp(url));
  assert.match(ctx.sent[0].text, new RegExp(url));
  assert.match((await v.a.get(url)).text, /studio@instapay/);
  assert.equal((await v.post(url, url, { reference: ' ' })).status, 400);
  assert.equal((await v.post(url, url, { reference: 'REF-1234' })).status, 303);
  const status = () => ctx.db.prepare('SELECT status, method FROM payments').get();
  assert.equal(status().status, 'pending');
  const s = await admin(ctx.app);
  assert.match((await s.a.get('/admin')).text, /REF-1234/);
  await s.post(`/admin/transfers/${t.id}/confirm`);
  assert.deepEqual(status(), { status: 'paid', method: 'fps' });
  assert.match((await v.a.get(url)).text, /Payment received/);
  assert.equal(ctx.sent.at(-1).subject, 'Payment received');
  assert.doesNotMatch((await s.a.get('/admin')).text, /REF-1234/);
});

test('a visitor cannot confirm, and an unsubmitted transfer cannot be confirmed', async () => {
  const ctx = make();
  const { v, t } = await bookClass(ctx);
  await v.post(`/pay/${t.token}`, `/admin/transfers/${t.id}/confirm`);
  const s = await admin(ctx.app);
  await s.post(`/admin/transfers/${t.id}/confirm`);
  assert.equal(ctx.db.prepare('SELECT status FROM payments').get().status, 'pending');
});

test('a transfer staff cannot find goes back to the client to correct', async () => {
  const ctx = make();
  const { v, t } = await bookClass(ctx);
  const url = `/pay/${t.token}`;
  await v.post(url, url, { reference: 'WRONG1' });
  const s = await admin(ctx.app);
  await s.post(`/admin/transfers/${t.id}/reject`);
  assert.match((await v.a.get(url)).text, /couldn&#39;t find|couldn't find/);
  await v.post(url, url, { reference: 'RIGHT1' });
  assert.equal(transfer(ctx.db).status, 'submitted');
});

test('money sent for a cancelled booking is flagged, never marked paid', async () => {
  const ctx = make();
  const { v, t } = await bookClass(ctx);
  await v.post(`/pay/${t.token}`, `/pay/${t.token}`, { reference: 'REF-9999' });
  cancelBooking(ctx.db, t.ref_id);
  const s = await admin(ctx.app);
  assert.match((await s.a.get('/admin')).text, /Refund if the money arrived/);
  await s.post(`/admin/transfers/${t.id}/confirm`);
  assert.equal(transfer(ctx.db).status, 'submitted');
});

test('a pass, membership and gift card are issued once, on confirmation', async () => {
  const ctx = make();
  ctx.db.exec("INSERT INTO pack_products (id,name,credits,price_cents,validity_days) VALUES (1,'5 classes',5,110000,60); INSERT INTO membership_plans (id,name,price_cents,unlimited) VALUES (1,'Unlimited',300000,1)");
  const s = await admin(ctx.app);
  const v = visitor(ctx.app);
  const count = (table) => ctx.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
  for (const [from, url, body, table] of [
    ['/buy', '/buy/pack/1', { email: 'b@t.test' }, 'passes'],
    ['/buy', '/buy/membership/1', { email: 'b@t.test' }, 'memberships'],
  ]) {
    const res = await v.post(from, url, body);
    assert.equal(res.status, 303);
    await v.post(res.headers.location, res.headers.location, { reference: 'REF-5555' });
    assert.equal(count(table), 0);
    const { id } = transfer(ctx.db);
    await s.post(`/admin/transfers/${id}/confirm`);
    await s.post(`/admin/transfers/${id}/confirm`);
    assert.equal(count(table), 1);
  }
  assert.deepEqual(ctx.db.prepare('SELECT method, amount_cents, stripe_session_id FROM payments ORDER BY id').all(), [
    { method: 'fps', amount_cents: 110000, stripe_session_id: null },
    { method: 'fps', amount_cents: 300000, stripe_session_id: null },
  ]);
  const card = await v.post('/gift-cards', '/gift-cards/buy', { amount: '500', purchaser_email: 'b@t.test', recipient_email: 'r@t.test' });
  await v.post(card.headers.location, card.headers.location, { reference: 'REF-6666' });
  const status = () => ctx.db.prepare('SELECT status FROM gift_cards').pluck().get();
  assert.equal(status(), 'pending');
  await s.post(`/admin/transfers/${transfer(ctx.db).id}/confirm`);
  assert.equal(status(), 'active');
  assert.ok(ctx.sent.some((m) => m.to === 'r@t.test'));
});

test('retreats are paid by InstaPay too', async () => {
  const ctx = make();
  ctx.db.exec("INSERT INTO workshops (id,title,starts_at,ends_at,price_cents) VALUES (1,'Retreat','2099-01-01T08:00:00Z','2099-01-01T16:00:00Z',180000)");
  const v = visitor(ctx.app);
  await v.post('/workshops/1', '/workshops/1/register', { name: 'A', email: 'a@t.test', waiver_agree: '1' });
  const t = transfer(ctx.db);
  await v.post(`/pay/${t.token}`, `/pay/${t.token}`, { reference: 'REF-7777' });
  await (await admin(ctx.app)).post(`/admin/transfers/${t.id}/confirm`);
  assert.equal(ctx.db.prepare('SELECT payment_status FROM workshop_registrations').pluck().get(), 'paid');
});

test('without an InstaPay address nothing changes, and a bad address is refused', async () => {
  const ctx = make({ currency: 'EGP' });
  const { res, t } = await bookClass(ctx);
  assert.equal(t, undefined);
  assert.doesNotMatch(res.text, /InstaPay/);
  const s = await admin(ctx.app);
  const saved = () => ctx.db.prepare("SELECT value FROM settings WHERE key = 'instapay_address'").pluck().get();
  await s.post('/admin/settings', { instapay_address: 'someone@example.com' });
  assert.equal(saved(), '');
  await s.post('/admin/settings', { instapay_address: 'yo@instapay' });
  assert.equal(saved(), 'yo@instapay');
});

test('with a payment link saved, the pay page leads with a button that opens it', async () => {
  const ctx = make({ ...INSTAPAY, instapay_link: 'https://ipn.eg/S/studio/instapay/abc' });
  const { v, t } = await bookClass(ctx);
  const { text } = await v.a.get(`/pay/${t.token}`);
  assert.match(text, /<a href="https:\/\/ipn\.eg\/S\/studio\/instapay\/abc" role="button"[^>]*><img [^>]*>Pay /);
  assert.match(text, /studio@instapay/);
});

test('with a WhatsApp number, one tap opens the chat and puts the payment on the dashboard', async () => {
  const ctx = make({ ...INSTAPAY, whatsapp_number: '201012345678' });
  const { v, t } = await bookClass(ctx);
  const url = `/pay/${t.token}`;
  assert.match((await v.a.get(url)).text, /Send screenshot on WhatsApp/);
  const res = await v.post(url, url, { via: 'whatsapp' });
  assert.equal(res.status, 303);
  const to = new URL(res.headers.location);
  assert.equal(to.origin + to.pathname, 'https://wa.me/201012345678');
  assert.match(to.searchParams.get('text'), new RegExp(`150[\\s\\S]*Yoga[\\s\\S]*YO-${t.id}[\\s\\S]*a@t\\.test`));
  assert.equal(ctx.db.prepare('SELECT status FROM payments').pluck().get(), 'pending');
  const s = await admin(ctx.app);
  assert.match((await s.a.get('/admin')).text, new RegExp(`WhatsApp YO-${t.id}`));
  await s.post(`/admin/transfers/${t.id}/confirm`);
  assert.equal(ctx.db.prepare('SELECT status FROM payments').pluck().get(), 'paid');
  assert.equal((await v.post('/gift-cards', url, { via: 'whatsapp' })).headers.location, url);
});

test('WhatsApp numbers are stored with their country code', async () => {
  const { whatsappNumber } = await import('../src/services/instapay.js');
  for (const n of ['01012345678', '+20 10 1234 5678', '0020-1012345678']) assert.equal(whatsappNumber(n), '201012345678');
  for (const n of ['', '12345', 'call me', '01012345678x']) assert.equal(whatsappNumber(n), null);
});
