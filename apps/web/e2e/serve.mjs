import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

/** Serves the built site in out/ with the headers Vercel sends, so the tests run under its CSP. */
const web = join(import.meta.dirname, '..');
const { headers } = JSON.parse(readFileSync(join(web, 'vercel.json'), 'utf8')).headers[0];
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
};

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = [pathname, `${pathname}.html`, `${pathname}/index.html`]
    .map((p) => join(web, 'out', p))
    .find((p) => existsSync(p) && statSync(p).isFile());
  for (const { key, value } of headers) res.setHeader(key, value);
  res.setHeader('Content-Type', TYPES[extname(file ?? '.html')] ?? 'application/octet-stream');
  res.statusCode = file ? 200 : 404;
  createReadStream(file ?? join(web, 'out/404.html')).pipe(res);
}).listen(Number(process.env.PORT));
