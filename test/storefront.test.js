import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { openDb, setSetting } from '../src/db/index.js';
import { createApp } from '../src/app.js';

const shell = { head: '<!--H-->', header: '<!--SHOP HEADER-->', footer: '<!--SHOP FOOTER-->', bodyClass: 'x' };
const make = (storefront) => {
  const db = openDb(':memory:');
  setSetting(db, 'setup_complete', '1');
  return createApp({ db, env: {}, storefront });
};

test('public pages use the shop header and footer; staff pages do not', async () => {
  const app = make({ get: async () => shell });
  for (const p of ['/', '/buy', '/workshops', '/appointments', '/gift-cards', '/magic-link', '/nope']) {
    const { text } = await request(app).get(p);
    assert.match(text, /SHOP HEADER[\s\S]*SHOP FOOTER/, p);
    assert.doesNotMatch(text, /pico\.min\.css/, p);
  }
  const login = await request(app).get('/admin/login');
  assert.doesNotMatch(login.text, /SHOP HEADER/);
});

test('booking still works when the shop has never been reachable', async () => {
  const res = await request(make({ get: async () => { throw new Error('down'); } })).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /site-nav/);
});

test('a preview site says its bookings are not real; a real one does not', async () => {
  for (const [env, says] of [[{ PREVIEW_MODE: '1' }, true], [{}, false]]) {
    const db = openDb(':memory:');
    setSetting(db, 'setup_complete', '1');
    const { text } = await request(createApp({ db, env, storefront: { get: async () => shell } })).get('/');
    assert.equal(/Test site/.test(text), says);
  }
});
