import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createUser } from '../src/services/auth.js';
import { book, cancelBooking } from '../src/services/booking.js';
import { testDb, makeClient, makeClassType, makeInstance, makePass, getPass, csrfToken } from './helpers.js';

// The token is fetched first: a request built earlier would miss its cookie.
const send = async (agent, url, tokenAgent, from, body) => {
  const _csrf = await csrfToken(tokenAgent, from);
  return agent.post(url).type('form').send({ ...body, _csrf });
};
const typed = (db, category, hours = null) => {
  const id = makeClassType(db);
  db.prepare('UPDATE class_types SET category = ?, cancel_window_hours = ? WHERE id = ?').run(category, hours, id);
  return id;
};
const passFor = (db, client, category) => {
  const id = makePass(db, client);
  db.prepare('UPDATE passes SET category = ? WHERE id = ?').run(category, id);
  return id;
};
const pack = (db, category, name, credits, price) => db.prepare(
  'INSERT INTO pack_products (category, name, credits, price_cents, validity_days) VALUES (?, ?, ?, ?, 30)'
).run(category, name, credits, price).lastInsertRowid;

test('a studio pass pays for studio classes only; a pass with no category pays for any', () => {
  const db = testDb();
  const client = makeClient(db);
  const studio = passFor(db, client, 'studio');
  const reformer = typed(db, 'reformer');
  assert.equal(book(db, client, makeInstance(db, reformer)).booking.paid_with, 'drop_in_manual');
  assert.equal(getPass(db, studio).credits_remaining, 10);
  assert.equal(book(db, client, makeInstance(db, typed(db, 'studio'))).booking.pass_id, studio);
  const any = passFor(db, client, '');
  assert.equal(book(db, client, makeInstance(db, reformer, { hoursFromNow: 50 })).booking.pass_id, any);
});

test('each class type keeps its own cancellation cut-off', () => {
  const db = testDb({ cancellation_window_hours: '12' });
  const client = makeClient(db);
  makePass(db, client);
  const late = (type) => cancelBooking(db, book(db, client, makeInstance(db, type, { hoursFromNow: 4 })).booking.id).late;
  assert.equal(late(typed(db, 'studio', 3)), false);
  assert.equal(late(typed(db, 'reformer', 6)), true);
  assert.equal(late(typed(db, 'other')), true);
});

test('a blend takes the discount off both packages and issues both passes once paid', async () => {
  const db = testDb({ currency: 'EGP', instapay_address: 's@instapay', blend_discount_percent: '10' });
  createUser(db, { email: 'o@t.test', password: 'password123', role: 'owner' });
  const app = createApp({ db, env: {}, mailer: { smtpConfigured: true, send: async () => {} } });
  const [s8, r4, s1] = [pack(db, 'studio', 'S8', 8, 200000), pack(db, 'reformer', 'R4', 4, 220000), pack(db, 'studio', 'S1', 1, 45000)];
  const a = request.agent(app);
  const buy = async (body) => send(a, '/buy/blend', a, '/buy', { email: 'b@t.test', ...body });
  assert.match((await a.get('/buy')).text, /Signature Blend/);
  assert.equal((await buy({ first: s8, second: s8 })).status, 400);
  assert.equal((await buy({ first: s1, second: r4 })).status, 400);
  const res = await buy({ first: s8, second: r4 });
  assert.equal(res.status, 303);
  const t = db.prepare('SELECT * FROM transfers').get();
  assert.equal(t.amount_cents, 378000);
  await send(a, res.headers.location, a, res.headers.location, { reference: 'REF-1' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM passes').pluck().get(), 0);

  const s = request.agent(app);
  await send(s, '/admin/login', s, '/admin/login', { email: 'o@t.test', password: 'password123' });
  const post = async (url, body = {}) => send(s, url, s, '/admin/settings', { ...body });
  await post(`/admin/transfers/${t.id}/confirm`);
  assert.deepEqual(db.prepare('SELECT category, credits_remaining, price_paid_cents FROM passes ORDER BY id').raw().all(),
    [['studio', 8, 180000], ['reformer', 4, 198000]]);
  assert.deepEqual(db.prepare('SELECT amount_cents, method, status FROM payments ORDER BY id').raw().all(),
    [[180000, 'fps', 'paid'], [198000, 'fps', 'paid']]);

  const p = db.prepare('SELECT * FROM passes ORDER BY id').get();
  await post(`/admin/clients/${p.client_id}/passes/${p.id}/expiry`, { expires_on: '2030-01-31' });
  await post(`/admin/clients/${p.client_id}/passes/${p.id}/expiry`, { expires_on: 'soon' });
  assert.equal(getPass(db, p.id).expires_on, '2030-01-31');
  assert.equal((await s.get(`/admin/clients/${p.client_id}`)).status, 200);
});

test('staff can set category, note, badge and cut-off', async () => {
  const db = testDb();
  createUser(db, { email: 'o@t.test', password: 'password123', role: 'owner' });
  const s = request.agent(createApp({ db, env: {}, mailer: { smtpConfigured: true, send: async () => {} } }));
  await send(s, '/admin/login', s, '/admin/login', { email: 'o@t.test', password: 'password123' });
  const post = async (url, body) => send(s, url, s, '/admin/settings', { ...body });
  await post('/admin/class-types', { name: 'Ref', category: ' Reformer ', cancel_window_hours: '6' });
  const t = () => db.prepare('SELECT id, name, category, cancel_window_hours AS h FROM class_types').get();
  assert.deepEqual({ ...t(), id: 0 }, { id: 0, name: 'Ref', category: 'reformer', h: 6 });
  await post(`/admin/class-types/${t().id}`, { name: 'Ref', category: 'studio', cancel_window_hours: '' });
  assert.equal(t().h, null);
  await post('/admin/products/pack', { name: 'P', credits: '4', price: '10', category: 'Studio', note: 'n', badge: 'Most loved' });
  const p = () => db.prepare('SELECT id, category, note, badge FROM pack_products').get();
  assert.equal(p().badge, 'Most loved');
  await post(`/admin/products/pack/${p().id}`, { name: 'P', credits: '4', price: '10', category: 'reformer', note: 'm', badge: '' });
  assert.deepEqual({ ...p(), id: 0 }, { id: 0, category: 'reformer', note: 'm', badge: '' });
  for (const url of ['/admin/products', '/admin/class-types']) assert.equal((await s.get(url)).status, 200);
});

test('a weekly slot shows its level to clients, and staff can change it', async () => {
  const db = testDb();
  createUser(db, { email: 'o@t.test', password: 'password123', role: 'owner' });
  const s = request.agent(createApp({ db, env: {}, mailer: { smtpConfigured: true, send: async () => {} } }));
  await send(s, '/admin/login', s, '/admin/login', { email: 'o@t.test', password: 'password123' });
  const slot = { class_type_id: String(makeClassType(db)), weekday: '1', start_time: '12:00' };
  await send(s, '/admin/rules', s, '/admin/settings', { ...slot, level: 'Level 1' });
  const id = db.prepare('SELECT id FROM class_instances ORDER BY starts_at DESC').pluck().get();
  assert.match((await s.get('/')).text, />Level 1</);
  assert.match((await s.get(`/class/${id}`)).text, />Level 1</);
  await send(s, `/admin/rules/${db.prepare('SELECT id FROM schedule_rules').pluck().get()}`, s, '/admin/settings', { ...slot, level: 'All levels' });
  assert.match((await s.get('/')).text, />All levels</);
  assert.match((await s.get('/admin/rules')).text, /All levels/);
});
