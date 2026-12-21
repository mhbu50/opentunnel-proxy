import { getState, setState } from './storage.js';

const PAC_SCHEME = { http: 'PROXY', https: 'HTTPS', socks4: 'SOCKS', socks5: 'SOCKS5' };

function setIcon(on) {
  const v = on ? 'on' : 'off';
  chrome.action.setIcon({
    path: { 16: `icons/${v}-16.png`, 32: `icons/${v}-32.png`, 48: `icons/${v}-48.png`, 128: `icons/${v}-128.png` },
  });
  chrome.action.setTitle({ title: on ? 'OpenTunnel — Connected' : 'OpenTunnel — Disconnected' });
  chrome.action.setBadgeText({ text: on ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
}

function buildSmartPac(server, domains, bypass) {
  const target = `${PAC_SCHEME[server.scheme]} ${server.host}:${server.port}`;
  const pac = `
var DOMAINS = ${JSON.stringify(domains.map(d => d.toLowerCase().replace(/^\*\./, '')))};
var BYPASS = ${JSON.stringify(bypass)};
function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  for (var i = 0; i < BYPASS.length; i++) {
    var b = BYPASS[i].toLowerCase();
    if (b === '<local>' ? isPlainHostName(host) : (host === b || shExpMatch(host, b))) return 'DIRECT';
  }
  for (var j = 0; j < DOMAINS.length; j++) {
    var d = DOMAINS[j];
    if (host === d || dnsDomainIs(host, '.' + d)) return '${target}';
  }
  return 'DIRECT';
}`;
  return pac;
}

async function applyProxy() {
  const st = await getState();
  const server = st.servers.find(s => s.id === st.activeServerId);
  if (!st.connected || !server) {
    await chrome.proxy.settings.clear({ scope: 'regular' });
    setIcon(false);
    if (st.connected && !server) await setState({ connected: false, lastError: 'No server selected' });
    return;
  }
  let value;
  if (st.mode === 'smart') {
    value = { mode: 'pac_script', pacScript: { data: buildSmartPac(server, st.smartDomains, st.bypassList), mandatory: true } };
  } else {
    value = {
      mode: 'fixed_servers',
      rules: {
        singleProxy: { scheme: server.scheme, host: server.host, port: Number(server.port) },
        bypassList: st.bypassList,
      },
    };
  }
  await chrome.proxy.settings.set({ value, scope: 'regular' });
  const { levelOfControl } = await chrome.proxy.settings.get({});
  if (levelOfControl !== 'controlled_by_this_extension') {
    await setState({ connected: false, lastError: 'Another extension or policy controls proxy settings' });
    setIcon(false);
    return;
  }
  await setState({ lastError: null });
  setIcon(true);
}

// Supply credentials for HTTP/HTTPS proxies that require auth.
const authAttempts = new Map();
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) return callback({});
    (async () => {
      const st = await getState();
      const server = st.servers.find(s => s.id === st.activeServerId);
      const tries = (authAttempts.get(details.requestId) || 0) + 1;
      authAttempts.set(details.requestId, tries);
      if (!st.connected || !server?.username || tries > 2) {
        if (tries > 2) await setState({ lastError: 'Proxy rejected the credentials' });
        return callback({});
      }
      callback({ authCredentials: { username: server.username, password: server.password || '' } });
    })();
  },
  { urls: ['<all_urls>'] },
  ['asyncBlocking']
);
const clearAuth = d => authAttempts.delete(d.requestId);
chrome.webRequest.onCompleted.addListener(clearAuth, { urls: ['<all_urls>'] });
chrome.webRequest.onErrorOccurred.addListener(clearAuth, { urls: ['<all_urls>'] });

chrome.proxy.onProxyError.addListener(err => {
  if (err.fatal) setState({ lastError: `Proxy error: ${err.error}` });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const relevant = ['connected', 'activeServerId', 'mode', 'smartDomains', 'bypassList', 'servers'];
  if (relevant.some(k => k in changes)) applyProxy();
});

chrome.runtime.onStartup.addListener(applyProxy);
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await applyProxy();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
