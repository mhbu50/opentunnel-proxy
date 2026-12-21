// Usage: node scripts/build.mjs  ->  dist/extension (unpacked) + dist/opentunnel-<version>.zip
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIcons } from './icons.mjs';
import { zip } from './zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src'), dist = join(root, 'dist'), out = join(dist, 'extension');

buildIcons(join(src, 'icons'));
rmSync(dist, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(src, out, { recursive: true });

const walk = d => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(out);

// Validate every file the manifest references exists.
const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
const refs = [
  manifest.background.service_worker, manifest.action.default_popup, manifest.options_page,
  ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
];
const missing = refs.filter(r => !existsSync(join(out, r)));
if (missing.length) { console.error('Missing files referenced by manifest:', missing); process.exit(1); }

const zipPath = join(dist, `opentunnel-${manifest.version}.zip`);
writeFileSync(zipPath, zip(files.map(f => ({ name: relative(out, f).split('\\').join('/'), data: readFileSync(f) }))));
console.log(`Built ${files.length} files -> ${relative(root, out)}/ and ${relative(root, zipPath)}`);
