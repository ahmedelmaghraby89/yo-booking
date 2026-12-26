// Shows the header and footer around an empty page: node storefront/preview.mjs
import http from 'node:http';
import { createStorefrontShell } from './shell.js';

const shell = createStorefrontShell({
  origin: process.env.STOREFRONT_URL || 'https://yo-wellness.myshopify.com',
  cacheFile: new URL('../data/storefront-shell.json', import.meta.url).pathname,
});
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/storefront/suggest') {
      const r = await shell.suggest(url.searchParams.toString());
      res.writeHead(r.status, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(r.body);
    }
    const s = await shell.get();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html lang="en" dir="ltr" class="no-js"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Book a class - Yo Wellness</title>
${s.head}</head><body class="${s.bodyClass}">${s.header}
<main id="MainContent" class="content-for-layout" style="min-height:600px"></main>
${s.footer}</body></html>`);
  } catch (err) {
    console.error(err);
    res.writeHead(502).end('Storefront unavailable');
  }
}).listen(process.env.PORT || 4100, () => console.log('http://localhost:' + (process.env.PORT || 4100)));
