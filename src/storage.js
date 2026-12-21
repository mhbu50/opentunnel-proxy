// Shared state helpers used by background, popup and options pages.
export const DEFAULTS = {
  connected: false,
  activeServerId: null,
  mode: 'all',            // 'all' = proxy everything, 'smart' = proxy only listed domains
  smartDomains: [],       // used in 'smart' mode
  bypassList: ['localhost', '127.0.0.1', '::1', '<local>'],
  servers: [],            // {id, name, scheme, host, port, username, password}
  lastError: null,
};

export async function getState() {
  const data = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...data };
}

export function setState(patch) {
  return chrome.storage.local.set(patch);
}

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function parseList(text) {
  return text.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
}

export function validateServer(s) {
  const errors = [];
  if (!s.name?.trim()) errors.push('Name is required');
  if (!['http', 'https', 'socks4', 'socks5'].includes(s.scheme)) errors.push('Invalid protocol');
  if (!/^[a-zA-Z0-9.\-:\[\]]+$/.test(s.host || '')) errors.push('Invalid host');
  const port = Number(s.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('Port must be 1–65535');
  if ((s.username || s.password) && s.scheme.startsWith('socks'))
    errors.push('Chrome does not support username/password for SOCKS proxies');
  return errors;
}
