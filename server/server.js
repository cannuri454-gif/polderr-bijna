import http from 'node:http';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createStore } from './store.js';
import { createExtractor } from './extract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.mp4': 'video/mp4' };
const error = (message, status = 400) => Object.assign(new Error(message), { status });

async function body(req) {
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw error('Use Content-Type: application/json.', 415);
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw error('Request body is too large.', 413);
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!result || Array.isArray(result) || typeof result !== 'object') throw new Error();
    return result;
  } catch { throw error('Request body must be a JSON object.'); }
}
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}

export async function createApp({ root = ROOT, dataDir = process.env.BIJNA_DATA_DIR || path.join(ROOT, 'server/data'), now, extractor = createExtractor() } = {}) {
  const store = await createStore({ root, dataDir, now });
  const rootReal = await realpath(root);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);
      if (pathname.startsWith('/api/')) {
        if (req.method === 'POST' && req.headers.origin && req.headers.origin !== url.origin) throw error('Cross-origin API writes are not allowed.', 403);
        if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true, ...extractor.config, storage: 'local-json', routing: 'demo-unverified' });
        if (req.method === 'GET' && pathname === '/api/cases') return json(res, 200, await store.list());
        const detail = pathname.match(/^\/api\/cases\/([^/]+)$/);
        if (req.method === 'GET' && detail) return json(res, 200, await store.get(detail[1]));
        if (req.method === 'POST' && pathname === '/api/extract') {
          const input = await body(req);
          if (typeof input.transcript !== 'string' || input.transcript.length > 12000) throw error('transcript must be a string of at most 12,000 characters.');
          if (input.mode != null && !['partial', 'final'].includes(input.mode)) throw error('mode must be partial or final.');
          if (input.context != null && (Array.isArray(input.context) || typeof input.context !== 'object')) throw error('context must be an object.');
          return json(res, 200, await extractor.extract(input.transcript, input.context || {}, input.mode || 'final'));
        }
        if (req.method === 'POST' && pathname === '/api/reports/clear-manual') { await body(req); return json(res, 200, await store.clearManualReports()); }
        if (req.method === 'POST' && pathname === '/api/reports') return json(res, 200, await store.report(await body(req)));
        const status = pathname.match(/^\/api\/cases\/([^/]+)\/status$/);
        if (req.method === 'POST' && status) return json(res, 200, await store.status(status[1], await body(req)));
        if (req.method === 'POST' && pathname === '/api/reset') return json(res, 200, await store.reset((await body(req)).resetId));
        return json(res, 404, { error: 'API endpoint not found.' });
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw error('Method not allowed.', 405);
      const parts = pathname.split('/').filter(Boolean);
      if (parts.some(part => part.startsWith('.') || part.includes('\\') || part.includes(':') || part === 'node_modules')
        || (parts.length && !['voice', 'sim', 'shared', 'index.html', 'favicon.ico'].includes(parts[0]))) throw error('File not found.', 404);
      let filename = path.resolve(root, `.${pathname}`);
      if (filename !== root && !filename.startsWith(`${root}${path.sep}`)) throw error('File not found.', 404);
      let info = await stat(filename);
      if (info.isDirectory()) {
        if (!pathname.endsWith('/')) { res.writeHead(302, { Location: `${pathname}/${url.search}` }); return res.end(); }
        filename = path.join(filename, 'index.html'); info = await stat(filename);
      }
      const finalPath = await realpath(filename);
      if (!finalPath.startsWith(`${rootReal}${path.sep}`) || !info.isFile()) throw error('File not found.', 404);
      const contentType = TYPES[path.extname(finalPath).toLowerCase()];
      if (!contentType) throw error('File not found.', 404);
      const bytes = await readFile(finalPath);
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': bytes.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
      return res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch (issue) {
      if (res.headersSent) { res.destroy(); return; }
      const status = issue.status || (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(issue.code) ? 404 : issue instanceof URIError ? 400 : 500);
      if (status === 500) console.error('[bijna] Request failed:', issue.code || issue.name || 'Error');
      json(res, status, { error: status === 500 ? 'Local server could not complete the request.' : status === 404 ? 'Not found.' : issue.message });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { server, store };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8000);
  const { server } = await createApp();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Bijna ready: http://localhost:${port}/voice/panel.html?demo=1`);
    console.log(`Municipality: http://localhost:${port}/voice/dashboard.html`);
    console.log('Local demo only. No municipality message is sent. Audio is not recorded.');
  });
  server.on('error', issue => { console.error(`Unable to start Bijna: ${issue.code || issue.message}`); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
