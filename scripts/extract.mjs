import { mkdir, writeFile } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Rebuild the static snapshot from the public Framer site, not its editable project.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = 'https://maddiebrennan.framer.website';
const routes = ['/', '/about', '/contact', '/work/goat', '/work/flight-club', '/work/alias', '/work/sneakers', '/work/earlier-work'];
const allowedAssets = new Set(['framerusercontent.com', 'fonts.gstatic.com']);
const assets = new Map();

async function download(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; site-migration/1.0)' } }, response => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        download(new URL(response.headers.location, url).href).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`${response.statusCode}: ${url}`));
        return;
      }
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.setTimeout(60000, () => request.destroy(new Error(`Timed out: ${url}`)));
    request.on('error', reject);
  });
}

function relativeUrl(from, to) {
  let result = path.posix.relative(from, to);
  if (!result.startsWith('.')) result = `./${result}`;
  return result;
}

function assetPath(url) {
  return `assets/${url.hostname}${url.pathname}`;
}

function localAsset(raw, pageDirectory) {
  const decoded = raw.replace(/&amp;/g, '&');
  const url = new URL(decoded);
  if (!allowedAssets.has(url.hostname)) return raw;
  // The untransformed image serves every srcset candidate and avoids storing
  // multiple dynamically generated CDN variants of the same original.
  url.search = '';
  url.hash = '';
  const destination = assetPath(url);
  assets.set(url.href, destination);
  return relativeUrl(pageDirectory, destination);
}

function localLink(raw, sourceUrl, pageDirectory) {
  if (raw.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(raw)) return raw;
  const decoded = raw.replace(/&amp;/g, '&');
  const url = new URL(decoded, sourceUrl);
  if (allowedAssets.has(url.hostname)) return localAsset(raw, pageDirectory);
  if (![new URL(site).hostname, 'physical-shares-353218.framer.app'].includes(url.hostname)) return raw;
  const normalized = url.pathname.replace(/\/$/, '') || '/';
  if (!routes.includes(normalized)) return raw;
  const target = normalized === '/' ? 'index.html' : `${normalized.slice(1)}/index.html`;
  return relativeUrl(pageDirectory, target) + url.search.replace(/&/g, '&amp;') + url.hash;
}

async function savePage(route) {
  const sourceUrl = `${site}${route}`;
  let html = (await download(sourceUrl)).toString('utf8');
  const pageDirectory = route === '/' ? '.' : route.slice(1);

  // The published runtime hydrates a site configured for Framer's original
  // domain and routes. The pre-rendered HTML and CSS are sufficient here;
  // omit the runtime so links stay within this static snapshot.
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  html = html.replace(/<link\b(?=[^>]*\brel=["']modulepreload["'])[^>]*>/gi, '');
  html = html.replace(/<link\b(?=[^>]*\brel=["'](?:preconnect|dns-prefetch)["'])[^>]*>/gi, '');
  html = html.replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/gi, '');
  html = html.replace(/<meta\b(?=[^>]*\bproperty=["']og:url["'])[^>]*>/gi, '');
  html = html.replace(/<link\b(?=[^>]*\brel=["'](?:icon|apple-touch-icon)["'])[^>]*>/gi, '');
  html = html.replace('</head>', `    <link rel="icon" type="image/png" href="${relativeUrl(pageDirectory, 'assets/favicon.png')}">\n</head>`);

  html = html.replace(/\bhref=(["'])(.*?)\1/gi, (match, quote, href) => `href=${quote}${localLink(href, sourceUrl, pageDirectory)}${quote}`);
  html = html.replace(/https:\/\/(?:framerusercontent\.com|fonts\.gstatic\.com)\/[^\s"'<>),]+/gi, url => localAsset(url, pageDirectory));

  const output = path.join(root, pageDirectory, 'index.html');
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, html, 'utf8');
  console.log(`Saved ${route}`);
}

for (const route of routes) await savePage(route);

const queue = [...assets];
let index = 0;
const errors = [];
async function worker() {
  while (index < queue.length) {
    const [url, destination] = queue[index++];
    try {
      const response = await download(url);
      const file = path.join(root, destination);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, response);
      console.log(`Saved ${destination}`);
    } catch (error) {
      errors.push(`${url}: ${error.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
if (errors.length) {
  console.error(`Failed to download ${errors.length} assets:\n${errors.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Saved ${routes.length} pages and ${queue.length} assets.`);
}