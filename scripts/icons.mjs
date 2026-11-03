// Copies the apps' icons from Atrium's checkout next to this one (../atrium/public/apps) into
// public/apps, where the page finds them by slug; the apps Atrium doesn't show (the landing,
// Prospekt) from their own brand folder. Run after an app gets its icon; the copies are committed,
// so the image build needs no Atrium.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';

const from = new URL('../../atrium/public/apps/', import.meta.url);
const to = new URL('../public/apps/', import.meta.url);
const OWN = { landing: 'landing', prospekt: 'prospekt' };
mkdirSync(to, { recursive: true });
const icons = readdirSync(from).filter((name) => name.endsWith('.svg'));
for (const name of icons) copyFileSync(new URL(name, from), new URL(name, to));
let own = 0;
for (const [slug, repo] of Object.entries(OWN)) {
  const file = new URL(`../../${repo}/brand/app-icon.svg`, import.meta.url);
  if (icons.includes(`${slug}.svg`) || !existsSync(file)) continue;
  copyFileSync(file, new URL(`${slug}.svg`, to));
  own++;
}
console.log(`${icons.length} icons copied from Atrium, ${own} from the apps' own brand folders.`);
