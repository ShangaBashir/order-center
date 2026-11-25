// Serves the built frontend (dist) and proxies /api to the backend, the way frontend/nginx.conf does
// in production:
//   - /api/tracking/events  -> backend, streamed without buffering (server-sent events)
//   - /api/*                -> backend, request bodies over 20 MB refused with 413 (client_max_body_size 20m)
//   - /assets/*             -> hashed build files, long cache
//   - anything else         -> the file if it exists, otherwise index.html (single-page app routes)
//
// usage: node serve.mjs --dist <dir> --port <port> --api http://127.0.0.1:<backendPort>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, all) => (cur.startsWith('--') ? [...acc, [cur.slice(2), all[i + 1]]] : acc), [])
);
const DIST = path.resolve(args.dist || 'dist');
const PORT = Number(args.port || 8080);
const API = new URL(args.api || 'http://127.0.0.1:5000');
const MAX_BODY = 20 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain',
  '.map': 'application/json', '.webmanifest': 'application/manifest+json',
};

const tooLarge = (res) => {
  res.writeHead(413, { 'Content-Type': 'text/html' });
  res.end('<html><head><title>413 Request Entity Too Large</title></head><body><center><h1>413 Request Entity Too Large</h1></center></body></html>');
};

function proxy(req, res) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_BODY) {
    req.resume();
    return tooLarge(res);
  }
  const isEvents = req.url.split('?')[0] === '/api/tracking/events';
  const headers = { ...req.headers };
  headers['x-real-ip'] = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
  headers['x-forwarded-proto'] = 'http';
  if (isEvents) headers.connection = '';

  const upstream = http.request(
    { hostname: API.hostname, port: API.port, method: req.method, path: req.url, headers },
    (up) => {
      const outHeaders = { ...up.headers };
      if (isEvents) outHeaders['x-accel-buffering'] = 'no';
      res.writeHead(up.statusCode || 502, outHeaders);
      if (isEvents) res.flushHeaders();
      up.pipe(res);
    }
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/html' });
    res.end('<html><body><h1>502 Bad Gateway</h1></body></html>');
  });
  if (isEvents) upstream.setTimeout(60 * 60 * 1000);

  let received = 0;
  req.on('data', (chunk) => {
    received += chunk.length;
    if (received > MAX_BODY) {
      upstream.destroy();
      req.unpipe(upstream);
      if (!res.headersSent) tooLarge(res);
    }
  });
  req.pipe(upstream);
  res.on('close', () => upstream.destroy());
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, urlPath);
  if (!file.startsWith(DIST)) {
    res.writeHead(403);
    return res.end();
  }
  let stat = null;
  try { stat = fs.statSync(file); } catch (e) { /* not found */ }
  if (stat && stat.isDirectory()) {
    file = path.join(file, 'index.html');
    try { stat = fs.statSync(file); } catch (e) { stat = null; }
  }
  if (!stat) {
    if (urlPath.startsWith('/assets/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    file = path.join(DIST, 'index.html');
  }
  const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' };
  if (urlPath.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=2592000, immutable';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/') || req.url === '/api') return proxy(req, res);
  return serveStatic(req, res);
});
server.keepAliveTimeout = 65000;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[e2e-web] serving ${DIST} on http://127.0.0.1:${PORT} (api -> ${API.origin})`);
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
