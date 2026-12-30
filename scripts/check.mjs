import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pages = ['index.html', 'about/index.html', 'contact/index.html', 'work/goat/index.html', 'work/flight-club/index.html', 'work/alias/index.html', 'work/sneakers/index.html', 'work/earlier-work/index.html'];
const base = 'https://example.com/maddie-brennan/';
let checked = 0;
const problems = [];

for (const page of pages) {
  const html = await readFile(path.join(root, page), 'utf8');
  const references = [];
  for (const match of html.matchAll(/\b(?:href|src)=(["'])(.*?)\1/gi)) references.push(match[2]);
  for (const match of html.matchAll(/\bsrcset=(["'])(.*?)\1/gi)) {
    for (const candidate of match[2].split(',')) references.push(candidate.trim().split(/\s+/)[0]);
  }
  for (const match of html.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/gi)) references.push(match[1]);

  for (const reference of references) {
    if (!reference || reference.startsWith('#') || /^(?:data:|mailto:|tel:|javascript:)/i.test(reference)) continue;
    const url = new URL(reference.replace(/&amp;/g, '&'), new URL(page, base));
    if (url.origin !== new URL(base).origin) continue;
    if (!url.pathname.startsWith('/maddie-brennan/')) {
      problems.push(`${page}: ${reference} escapes the Pages project path`);
      continue;
    }
    const localPath = decodeURIComponent(url.pathname.slice('/maddie-brennan/'.length));
    try {
      const info = await stat(path.join(root, localPath));
      if (!info.isFile()) problems.push(`${page}: ${reference} is not a file`);
    } catch {
      problems.push(`${page}: missing ${reference}`);
    }
    checked++;
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Checked ${checked} local references across ${pages.length} pages under a GitHub Pages project path.`);
}