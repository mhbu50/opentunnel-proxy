import { getState, setState } from '../storage.js';

const $ = id => document.getElementById(id);
let currentHost = null;

async function currentTabHost() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const u = new URL(tab?.url || '');
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : null;
  } catch { return null; }
}

async function render() {
  const st = await getState();
  const hasServers = st.servers.length > 0;
  $('empty').hidden = hasServers;

  const sel = $('server');
  sel.replaceChildren(...st.servers.map(s => {
    const o = new Option(`${s.name} (${s.scheme.toUpperCase()})`, s.id);
    o.selected = s.id === st.activeServerId;
    return o;
  }));
  sel.disabled = !hasServers;

  const on = st.connected && hasServers;
  $('power').setAttribute('aria-pressed', String(on));
  $('power').disabled = !hasServers;
  $('powerLabel').textContent = on ? 'Disconnect' : 'Connect';
  const active = st.servers.find(s => s.id === st.activeServerId);
  $('status').textContent = on ? `Connected · ${active?.name ?? ''}` : 'Disconnected';
  $('status').classList.toggle('on', on);

  $('error').hidden = !st.lastError;
  $('error').textContent = st.lastError || '';

  document.querySelectorAll('.segmented button').forEach(b =>
    b.setAttribute('aria-checked', String(b.dataset.mode === st.mode)));

  const site = $('toggleSite');
  site.hidden = !(st.mode === 'smart' && currentHost);
  if (!site.hidden) {
    const listed = st.smartDomains.includes(currentHost);
    site.textContent = listed ? `Stop proxying ${currentHost}` : `Proxy ${currentHost}`;
    site.dataset.listed = String(listed);
  }
}

async function checkIp() {
  $('ip').textContent = '…';
  try {
    const r = await fetch('https://api.ipify.org?format=json', { cache: 'no-store' });
    $('ip').textContent = (await r.json()).ip;
  } catch {
    $('ip').textContent = 'unavailable';
  }
}

$('power').addEventListener('click', async () => {
  const st = await getState();
  const activeServerId = st.activeServerId && st.servers.some(s => s.id === st.activeServerId)
    ? st.activeServerId : st.servers[0]?.id ?? null;
  await setState({ connected: !st.connected, activeServerId, lastError: null });
  setTimeout(checkIp, 600);
});

$('server').addEventListener('change', e => setState({ activeServerId: e.target.value, lastError: null }));

document.querySelectorAll('.segmented button').forEach(b =>
  b.addEventListener('click', () => setState({ mode: b.dataset.mode })));

$('toggleSite').addEventListener('click', async () => {
  const st = await getState();
  const set = new Set(st.smartDomains);
  set.has(currentHost) ? set.delete(currentHost) : set.add(currentHost);
  await setState({ smartDomains: [...set] });
});

$('checkIp').addEventListener('click', checkIp);
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('addServer').addEventListener('click', () => chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener(render);

currentHost = await currentTabHost();
render();
