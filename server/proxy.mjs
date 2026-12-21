// OpenTunnel proxy server: HTTP forward proxy (CONNECT + plain HTTP) with Basic auth.
// No dependencies. Config via env:
//   PROXY_PORT (default 8899), PROXY_HOST (default 0.0.0.0)
//   PROXY_USER, PROXY_PASS (required)
//   SELF_IPS (comma list of this server's public IPs, blocked as destinations)
//   ALLOW_IPS (comma list of IPs/IPv4 CIDRs that may use the proxy without a password)
//   LOG_REQUESTS=1 (log each request's client, destination and result)
//   TLS_CERT, TLS_KEY (optional: serve as an HTTPS proxy)
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';
import { readFileSync, statSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PROXY_PORT || 8899);
const HOST = process.env.PROXY_HOST || '0.0.0.0';
const USER = process.env.PROXY_USER, PASS = process.env.PROXY_PASS;
if (!USER || !PASS || PASS.length < 12) {
  console.error('PROXY_USER and PROXY_PASS (12+ chars) must be set');
  process.exit(1);
}
// Public IPs of this machine: also blocked, so clients can't reach services on it.
const SELF_IPS = new Set((process.env.SELF_IPS || '').split(',').map(s => s.trim()).filter(Boolean));
// Trusted client IPs: no password needed. Entries: exact IP or IPv4 CIDR (e.g. 188.248.0.0/16).
const ALLOW = (process.env.ALLOW_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
const ip4 = a => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
function trusted(ip) {
  const a = ip.replace(/^::ffff:/, '');
  return ALLOW.some(e => {
    if (!e.includes('/')) return e === a;
    const [base, bits] = e.split('/');
    if (!net.isIPv4(a) || !net.isIPv4(base)) return false;
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
    return (ip4(a) & mask) === (ip4(base) & mask);
  });
}
const LOG = process.env.LOG_REQUESTS === '1';
const log = (...a) => LOG && console.log(...a);
const EXPECTED = Buffer.from('Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64'));

// ---- brute-force protection: 50 failures in 10 min -> 15 min ban per IP.
// Browsers open many connections at once, so a stale password fails many times quickly;
// the threshold is high and a correct login clears the record.
const failures = new Map();
function banned(ip) {
  const f = failures.get(ip);
  return f && f.until > Date.now();
}
function recordFailure(ip) {
  const now = Date.now();
  const f = failures.get(ip) || { count: 0, first: now, until: 0 };
  if (now - f.first > 600_000) Object.assign(f, { count: 0, first: now });
  if (++f.count >= 50) { f.until = now + 900_000; console.warn(`banned ${ip} for 15 min`); }
  failures.set(ip, f);
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of failures) if (f.until < now && now - f.first > 600_000) failures.delete(ip);
}, 60_000).unref();

function authorized(req) {
  const h = Buffer.from(req.headers['proxy-authorization'] || '');
  return h.length === EXPECTED.length && timingSafeEqual(h, EXPECTED);
}

// ---- block internal destinations (SSRF protection)
function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      a >= 224 || SELF_IPS.has(ip);
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('ff');
}
// Resolve to ALL addresses (IPv4 first, since many servers have no IPv6 route) and reject
// the request if any is internal. Callers connect to the checked IPs (no DNS-rebinding).
async function resolveAllPublic(host) {
  const h = host.replace(/^\[|\]$/g, '');
  const list = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await dns.lookup(h, { all: true });
  if (!list.length) throw Object.assign(new Error('no address'), { status: 502 });
  if (list.some(a => isPrivate(a.address))) throw Object.assign(new Error('destination not allowed'), { status: 403 });
  return list.sort((a, b) => a.family - b.family).map(a => a.address);
}
async function resolvePublic(host) { return (await resolveAllPublic(host))[0]; }

// Try each address in turn until one connects.
function connectAny(addrs, port, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    let i = 0, lastErr;
    const next = () => {
      if (i >= addrs.length) return reject(lastErr || new Error('connect failed'));
      const s = net.connect({ host: addrs[i++], port, timeout });
      s.once('connect', () => { s.setTimeout(0); s.removeAllListeners('error'); resolve(s); });
      s.once('timeout', () => s.destroy(new Error('connect timeout')));
      s.once('error', e => { lastErr = e; s.destroy(); next(); });
    };
    next();
  });
}

function deny(res, status, msg, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close', ...extra });
  res.end(msg + '\n');
}
function denySocket(sock, status, msg, extra = '') {
  sock.end(`HTTP/1.1 ${status} ${msg}\r\n${extra}Connection: close\r\nContent-Length: 0\r\n\r\n`);
}
const AUTH_HDR = 'Proxy-Authenticate: Basic realm="OpenTunnel"\r\n';

function gate(req, ip) {
  if (trusted(ip)) return null;
  if (!authorized(req)) {
    if (banned(ip)) return [429, 'Too Many Requests'];
    if (req.headers['proxy-authorization']) recordFailure(ip);
    return [407, 'Proxy Authentication Required'];
  }
  failures.delete(ip); // the right password always works, even from a banned IP
  return null;
}

const handler = async (req, res) => {
  const ip = req.socket.remoteAddress;
  const g = gate(req, ip);
  log(`${ip} ${req.method} ${req.url} -> ${g ? g[0] : 'ok'}`);
  if (g) return deny(res, g[0], g[1], g[0] === 407 ? { 'Proxy-Authenticate': 'Basic realm="OpenTunnel"' } : {});
  let url;
  try { url = new URL(req.url); } catch { return deny(res, 400, 'Bad Request'); }
  if (url.protocol !== 'http:') return deny(res, 400, 'Only http:// URLs (use CONNECT for https)');
  try {
    const addr = await resolvePublic(url.hostname);
    const headers = { ...req.headers };
    for (const h of ['proxy-authorization', 'proxy-connection', 'connection', 'keep-alive']) delete headers[h];
    const up = http.request({
      host: addr, port: url.port || 80, method: req.method, path: url.pathname + url.search,
      headers, servername: url.hostname, timeout: 30_000,
    }, upRes => { res.writeHead(upRes.statusCode, upRes.headers); upRes.pipe(res); });
    up.on('timeout', () => up.destroy(new Error('timeout')));
    up.on('error', e => res.headersSent ? res.destroy() : deny(res, 502, 'Bad Gateway: ' + e.message));
    req.pipe(up);
  } catch (e) {
    deny(res, e.status || 502, e.message);
  }
};

const onConnect = async (req, client, head) => {
  const ip = client.remoteAddress;
  client.on('error', () => {});
  const g = gate(req, ip);
  log(`${ip} CONNECT ${req.url} -> ${g ? g[0] : 'ok'}`);
  if (g) return denySocket(client, g[0], g[1], g[0] === 407 ? AUTH_HDR : '');
  const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url || '');
  if (!m) return denySocket(client, 400, 'Bad Request');
  try {
    const addrs = await resolveAllPublic(m[1]);
    const up = await connectAny(addrs, Number(m[2]));
    if (client.destroyed) return up.destroy();
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head?.length) up.write(head);
    up.pipe(client); client.pipe(up);
    up.setTimeout(300_000, () => up.destroy());
    up.on('error', () => client.destroy());
    client.on('close', () => up.destroy());
  } catch (e) {
    log(`${ip} CONNECT ${req.url} failed: ${e.message}`);
    if (!LOG) console.warn(`CONNECT ${req.url} failed: ${e.message}`);
    denySocket(client, e.status || 502, e.status === 403 ? 'Forbidden' : 'Bad Gateway');
  }
};

const tls = process.env.TLS_CERT && process.env.TLS_KEY;
const server = tls
  ? https.createServer({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) }, handler)
  : http.createServer(handler);
server.on('connect', onConnect);

// Reload the certificate when the files change (e.g. after a Let's Encrypt renewal), no restart needed.
if (tls) {
  let lastMtime = 0;
  setInterval(() => {
    try {
      const m = statSync(process.env.TLS_CERT).mtimeMs;
      if (lastMtime && m !== lastMtime) {
        server.setSecureContext({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) });
        console.log('TLS certificate reloaded');
      }
      lastMtime = m;
    } catch (e) { console.warn('TLS reload failed:', e.message); }
  }, 3_600_000).unref();
  lastMtime = statSync(process.env.TLS_CERT).mtimeMs;
}
server.on('clientError', (_e, sock) => sock.destroy());
server.headersTimeout = 20_000;
server.listen(PORT, HOST, () => console.log(`OpenTunnel ${tls ? 'HTTPS' : 'HTTP'} proxy listening on ${HOST}:${PORT}`));
