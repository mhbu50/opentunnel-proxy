import { getState, setState, uid, parseList, validateServer } from '../storage.js';

const $ = id => document.getElementById(id);
const form = $('serverForm');
let editingId = null;

function cell(text) { const td = document.createElement('td'); td.textContent = text; return td; }

async function renderServers() {
  const { servers, activeServerId } = await getState();
  const tbody = document.querySelector('#servers tbody');
  tbody.replaceChildren(...servers.map(s => {
    const tr = document.createElement('tr');
    tr.append(
      cell(s.name + (s.id === activeServerId ? ' ★' : '')),
      cell(s.scheme.toUpperCase()),
      cell(`${s.host}:${s.port}`),
      cell(s.username ? 'yes' : '—'),
    );
    const td = document.createElement('td');
    td.className = 'actions';
    const edit = Object.assign(document.createElement('button'), { className: 'btn', textContent: 'Edit' });
    edit.onclick = () => startEdit(s);
    const del = Object.assign(document.createElement('button'), { className: 'btn danger', textContent: 'Delete' });
    del.onclick = () => removeServer(s.id);
    td.append(edit, del);
    tr.append(td);
    return tr;
  }));
  $('servers').hidden = servers.length === 0;
  $('noServers').hidden = servers.length > 0;
}

function startEdit(s) {
  editingId = s.id;
  for (const k of ['name', 'scheme', 'host', 'port', 'username', 'password']) form.elements[k].value = s[k] ?? '';
  $('formTitle').textContent = 'Edit server';
  $('saveBtn').textContent = 'Save changes';
  $('cancelEdit').hidden = false;
  form.scrollIntoView({ behavior: 'smooth' });
}

function resetForm() {
  editingId = null;
  form.reset();
  $('formErrors').textContent = '';
  $('formTitle').textContent = 'Add server';
  $('saveBtn').textContent = 'Add server';
  $('cancelEdit').hidden = true;
}

async function removeServer(id) {
  if (!confirm('Delete this server?')) return;
  const st = await getState();
  const servers = st.servers.filter(s => s.id !== id);
  const patch = { servers };
  if (st.activeServerId === id) Object.assign(patch, { activeServerId: servers[0]?.id ?? null, connected: false });
  await setState(patch);
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(form));
  const server = {
    id: editingId || uid(), name: f.name.trim(), scheme: f.scheme, host: f.host.trim(),
    port: Number(f.port), username: f.username.trim(), password: f.password,
  };
  const errors = validateServer(server);
  if (errors.length) { $('formErrors').textContent = errors.join(' · '); return; }
  const st = await getState();
  const servers = editingId ? st.servers.map(s => (s.id === editingId ? server : s)) : [...st.servers, server];
  await setState({ servers, activeServerId: st.activeServerId ?? server.id });
  resetForm();
});
$('cancelEdit').onclick = resetForm;

$('exportBtn').onclick = async () => {
  const { servers, smartDomains, bypassList } = await getState();
  const safe = servers.map(({ password, ...s }) => s); // never export passwords
  const blob = new Blob([JSON.stringify({ servers: safe, smartDomains, bypassList }, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'opentunnel-config.json' });
  a.click();
  URL.revokeObjectURL(a.href);
};

$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const st = await getState();
    const incoming = (data.servers || []).map(s => ({
      id: uid(), name: String(s.name || ''), scheme: s.scheme, host: String(s.host || ''),
      port: Number(s.port), username: String(s.username || ''), password: String(s.password || ''),
    }));
    const bad = incoming.filter(s => validateServer(s).length);
    if (bad.length) throw new Error(`${bad.length} server(s) are invalid`);
    await setState({
      servers: [...st.servers, ...incoming],
      activeServerId: st.activeServerId ?? incoming[0]?.id ?? null,
      ...(Array.isArray(data.smartDomains) && { smartDomains: data.smartDomains.map(String) }),
      ...(Array.isArray(data.bypassList) && { bypassList: data.bypassList.map(String) }),
    });
    await loadLists();
    alert(`Imported ${incoming.length} server(s).`);
  } catch (err) {
    alert('Import failed: ' + err.message);
  }
  e.target.value = '';
};

async function loadLists() {
  const { smartDomains, bypassList } = await getState();
  $('smartDomains').value = smartDomains.join('\n');
  $('bypassList').value = bypassList.join('\n');
}

$('saveLists').onclick = async () => {
  const smartDomains = parseList($('smartDomains').value).map(d => d.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''));
  await setState({ smartDomains: [...new Set(smartDomains)], bypassList: parseList($('bypassList').value) });
  $('saved').hidden = false;
  setTimeout(() => ($('saved').hidden = true), 1500);
};

chrome.storage.onChanged.addListener(changes => {
  if ('servers' in changes || 'activeServerId' in changes) renderServers();
  if ('smartDomains' in changes && document.activeElement !== $('smartDomains')) loadLists();
});

renderServers();
loadLists();
