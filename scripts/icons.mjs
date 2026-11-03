// Copies the apps' icons from Atrium's checkout next to this one (../atrium/public/apps) into
// public/apps, where the page finds them by slug. Run after an app gets its icon; the copies are
// committed, so the image build needs no Atrium.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';

const from = new URL('../../atrium/public/apps/', import.meta.url);
const to = new URL('../public/apps/', import.meta.url);
mkdirSync(to, { recursive: true });
const icons = readdirSync(from).filter((name) => name.endsWith('.svg'));
for (const name of icons) copyFileSync(new URL(name, from), new URL(name, to));
console.log(`${icons.length} icons copied from Atrium.`);
