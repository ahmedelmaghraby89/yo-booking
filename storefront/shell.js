// Pulls the live header and footer out of the Shopify storefront so the
// booking site renders exactly what the shop renders. The theme stays the
// single source of truth: edit the menu or footer in Shopify and the booking
// site picks it up when the cache expires.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;

// Inline scripts the header needs, recognised by something only they contain.
// Everything else inline (analytics, checkout, captcha, Shop Pay) is dropped.
const KEEP_INLINE = [
  'window.DeviceUtils ||=',
  'announcement-bar-closed=',
  'const optionalScripts',
  "customElements.define('page-overlay'",
  'window.initResponsiveIcons',
  'DeviceUtils.updateHeaderSizes',
  'window.routes = {',
  'const desktopScripts',
  'navigation-badges-data',
  'footer_new', // newsletter block behaviour
];
// The cart drawer needs the shop's own cookies, so the cart icon is a link.
const DROP_ASSET = /\/assets\/(cart|cart-discount|cart-drawer)\.js/;

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

function between(html, start, end) {
  const from = html.search(start);
  if (from < 0) return null;
  const rest = html.slice(from);
  const m = end.exec(rest);
  return m ? rest.slice(0, m.index + m[0].length) : null;
}

function keepScript(attrs, body) {
  const src = /\bsrc="([^"]+)"/.exec(attrs);
  if (src) return /\/cdn\/shop\/t\/\d+\/assets\//.test(src[1]) && !DROP_ASSET.test(src[1]);
  return KEEP_INLINE.some((marker) => body.includes(marker) || attrs.includes(marker));
}

const filterScripts = (html) =>
  html.replace(SCRIPT_RE, (tag, attrs, body) => (keepScript(attrs, body) ? tag : ''));

const scriptsOf = (html) =>
  [...html.matchAll(SCRIPT_RE)].filter((m) => keepScript(m[1], m[2])).map((m) => m[0]).join('\n');

/** Point every relative URL back at the shop. */
export function absolutize(html, origin) {
  const host = new URL(origin).host;
  return html
    .replace(/\b(href|src|action)="\/(?!\/)/g, `$1="${origin}/`)
    .replaceAll(`"//${host}/`, `"https://${host}/`)
    .replaceAll(`url(//${host}/`, `url(https://${host}/`)
    .replaceAll(`url("//${host}/`, `url("https://${host}/`)
    .replaceAll(`, //${host}/`, `, https://${host}/`);
}

export function extractShell(html, origin) {
  const headHtml = between(html, /<head\b/, /<\/head>/);
  const header = between(html, /<!-- BEGIN sections: header-group -->/, /<!-- END sections: header-group -->/);
  const footer = between(html, /<!-- BEGIN sections: footer-group -->/, /<!-- END sections: footer-group -->/);
  if (!headHtml || !header || !footer) {
    throw new Error('Storefront page is missing its head, header or footer section group');
  }

  const styles = [
    ...headHtml.matchAll(/<link\b[^>]*(?:rel="stylesheet"|rel="icon"|as="font")[^>]*>|<style\b[^>]*>[\s\S]*?<\/style>/g),
  ].map((m) => m[0]).filter((t) => !/accelerated-checkout/.test(t));

  const tail = html.slice(html.indexOf('<!-- END sections: footer-group -->'));
  const bodyClass = (/<body[^>]*class="([^"]*)"/.exec(html)?.[1] || '')
    .replace(/\s*(is-start-rendering|reveal-on-scroll)\b/g, '');

  // Signing in happens on the shop, so the account widget becomes a link that
  // wraps the same icon.
  const linkedHeader = filterScripts(header)
    .replace(/<shopify-store\b[^>]*>\s*<\/shopify-store>/g, '')
    .replace(/<shopify-account\b[^>]*>/g, `<a href="${origin}/account" class="link-unstyled account-link">`)
    .replace(/<\/shopify-account>/g, '</a>')
    .replace(/<cart-discount[\s\S]*?<\/cart-discount>/g, '');

  return {
    head: absolutize([
      '<script>window.Shopify=window.Shopify||{};</script>',
      ...styles,
      scriptsOf(headHtml),
    ].join('\n'), origin),
    header: absolutize(linkedHeader, origin),
    footer: absolutize(`${filterScripts(footer)}\n${scriptsOf(tail)}`, origin)
      // Search suggestions go through this site; the shop sends no CORS header.
      .replace("predictive_search_url: '/search/suggest'", "predictive_search_url: '/storefront/suggest'")
      .replace("cart_url: '/cart'", `cart_url: '${origin}/cart'`),
    bodyClass,
  };
}

/**
 * createStorefrontShell({ origin, page?, cacheFile?, ttlMs?, fetch?, now? })
 * get() returns { head, header, footer, bodyClass }. When the shop can't be
 * reached it serves the last good copy, from memory or from cacheFile.
 */
export function createStorefrontShell({
  origin, page = '/pages/classes', cacheFile, ttlMs = DEFAULT_TTL_MS,
  fetch: fetchFn = globalThis.fetch, now = Date.now,
}) {
  const base = origin.replace(/\/+$/, '');
  let current = null;
  let refreshAt = 0;
  let inflight = null;

  if (cacheFile) {
    try { current = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* first run */ }
  }

  async function refresh() {
    try {
      const res = await fetchFn(base + page, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Storefront answered ${res.status}`);
      current = extractShell(await res.text(), base);
      refreshAt = now() + ttlMs;
      if (cacheFile) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(`${cacheFile}.tmp`, JSON.stringify(current));
        fs.renameSync(`${cacheFile}.tmp`, cacheFile);
      }
    } catch (err) {
      refreshAt = now() + RETRY_AFTER_FAILURE_MS;
      console.warn('[storefront] keeping the last header and footer:', err.message);
      if (!current) throw err;
    } finally {
      inflight = null;
    }
  }

  return {
    async get() {
      if (now() >= refreshAt) inflight ||= refresh();
      // A stale copy is served at once while the refresh runs behind it.
      if (!current) await inflight;
      else inflight?.catch(() => {});
      return current;
    },
    /** HTML fragment for the header's live search box. */
    async suggest(queryString) {
      const res = await fetchFn(`${base}/search/suggest?${queryString}`, { signal: AbortSignal.timeout(8000) });
      return { status: res.status, body: absolutize(await res.text(), base) };
    },
  };
}
