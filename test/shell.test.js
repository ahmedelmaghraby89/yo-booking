import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorefrontShell, extractShell } from '../storefront/shell.js';

const page = (menu = 'Classes') => `<html><head><link rel="stylesheet" href="//shop.test/cdn/shop/t/1/assets/a.css">
<script src="//shop.test/cdn/shop/t/1/assets/global.js"></script><script src="https://cdn.shopify.com/track.js"></script>
<script>trackEverything()</script></head><body class="template-page is-start-rendering">
<!-- BEGIN sections: header-group --><a href="/pages/classes">${menu}</a><shopify-account menu="x"><svg></svg></shopify-account><!-- END sections: header-group -->
<main>secret page body</main>
<!-- BEGIN sections: footer-group --><form action="/contact"></form><!-- END sections: footer-group --></body></html>`;
const ok = (body) => async () => ({ ok: true, status: 200, text: async () => body });

test('keeps header, footer and theme assets; drops page body and tracking', () => {
  const s = extractShell(page(), 'https://shop.test');
  const all = s.head + s.header + s.footer;
  assert.match(s.header, /href="https:\/\/shop\.test\/pages\/classes"/);
  assert.match(s.header, /<a href="https:\/\/shop\.test\/account"/);
  assert.match(s.footer, /action="https:\/\/shop\.test\/contact"/);
  assert.match(s.head, /https:\/\/shop\.test\/cdn\/shop\/t\/1\/assets\/global\.js/);
  assert.doesNotMatch(all, /track|secret page body/);
  assert.equal(s.bodyClass, 'template-page');
});

test('refreshes after the TTL and survives an outage', async () => {
  let t = 0; let impl = ok(page('Old'));
  const shell = createStorefrontShell({ origin: 'https://shop.test/', ttlMs: 100, now: () => t, fetch: (...a) => impl(...a) });
  assert.match((await shell.get()).header, /Old/);
  impl = ok(page('New')); t = 101;
  await shell.get(); await new Promise((r) => setTimeout(r, 5));
  assert.match((await shell.get()).header, /New/);
  impl = async () => { throw new Error('down'); }; t = 300;
  await shell.get(); await new Promise((r) => setTimeout(r, 5));
  assert.match((await shell.get()).header, /New/);
});
