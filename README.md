# Dashboard

The owner's control center for every app: their settings, their layout and the family's defaults,
changed in one place instead of in code. Planned for dashboard.ewolution.cloud, behind Cloudflare
Access; built locally so far (`plans/dashboard.md` in the workspace has the phases).

- **Every app's settings, from its own manifest.** An app says what it takes in `ewo.config.json`;
  Dashboard draws the control each type asks for (a switch, a choice, a number, a line of text, a
  list in order, a pick of n, a list of items with fields, a wall of tiles) and checks every value
  against it.
- **The family's defaults.** Language, theme, sounds and motion for every app at once, with a table
  of who gets what and where each value comes from. A visitor's own choice on their device always
  wins; an app can keep its own default, or have only one.
- **Layout pages.** Atrium's wall (drag to move, the corner to resize, the phone's order and
  heights), the landing's three pins and the order of its rows, Aale Spiele's games on and off.
- **History.** Every change is a revision, newest first; Revert puts the value before it back as a
  new change.
- Look A, the Ledger: hairlines, Geist and Geist Mono, monochrome, light and dark, English and
  German. Every control is one of Folio's elements (`vendor/ewo`). Desktop first, with a phone
  layout below 760 px (top bar and tabs; the wall's grids shown, not edited).

## How it works

```
app server ──PUT /v1/manifest/<slug>──▶ ┌──────────────┐ ◀── the page (/api, behind Access)
           ◀─GET /v1/config/<slug>───── │  Dashboard   │
             (ETag, 304 until a change) │  SQLite      │
the landing ◀─GET /v1/resolved/landing─ └──────────────┘
```

Two listeners. The public one (`PORT`, 8080) serves the page and its API (`/api/state`,
`/api/history`, `PUT /api/values/<scope>/<key>`, `POST /api/revert/<id>`); every request needs a
valid Cloudflare Access token, and a change needs `Sec-Fetch-Site: same-origin` and a JSON body. The
internal one (`INTERNAL_PORT`, 8081) is for the apps on the NAS's Docker network only: an app
announces its manifest and polls its values with an ETag.

- `server/dashboard.mjs`: the rules. Manifests are checked with Folio's `config-core` (a bad
  setting is dropped and listed, the rest kept); a value equal to what the app gets anyway is stored
  as nothing set; `since` (the setting's revision) refuses a change made on a stale page (409); a
  fixed setting refuses every value; a setting no longer in the manifest can still be cleared;
  revert is refused when the old value no longer fits.
- `server/store.mjs`: `node:sqlite` (WAL): apps and their manifests, values per scope (`family` or
  an app's slug), revisions. A snapshot of the values every night at 03:30 in `/data/snapshots`
  (the last 30).
- `server/catalog.json`: the apps Dashboard knows (name, host, group), so the overview lists them
  before they announce anything.
- What an app gets: fixed > set for the app > the app's own default > set for the family >
  built-in. Folio's `config-server` resolves it in the app (and keeps the last answer when
  Dashboard is down); `config-client` reads it in the page.
- The page (`src/`): Svelte 5. `lib/data.svelte.ts` holds the state from `/api/state`; a control
  shows its change at once, the change goes out one request per setting at a time (the latest
  kept), and a refusal puts the server's value back with a toast.

## Run it

```bash
npm install
npm run mock        # http://127.0.0.1:7610: the 28 fixture manifests announced, a few changes made, fresh each start
npm run dev         # the same without fixtures (data in .dev/data)
npm run check       # svelte-check
npm test            # the rules, the store, both HTTP faces, the Access guard, Folio's helper against the server
npm run icons       # copy the apps' icons from ../atrium/public/apps
npm run build && DASHBOARD_OPEN=1 DASHBOARD_DATA=.dev/prod npm start   # the production server, Access off
```

| Variable | Default | |
| --- | --- | --- |
| `PORT`, `INTERNAL_PORT` | `8080`, `8081` | the page's port, the apps' port |
| `HOST`, `INTERNAL_HOST` | `0.0.0.0` | where each listens |
| `DASHBOARD_DATA` | `/data` | the database and the snapshots |
| `DASHBOARD_ACCESS_TEAM`, `DASHBOARD_ACCESS_AUD` | — | Cloudflare Access; without them every page request gets 503 |
| `DASHBOARD_OPEN` | — | `1` turns the Access check off (local only) |
| `DASHBOARD_OPS` | — | a JSON file with each app's state and last deploy, until Pulse feeds it |

Folio's elements and helpers are vendored: in Folio, `npm run vendor -- dashboard`.

## Deploy

Not yet: Phase 3 (`/new-app dashboard`) gives it its port, stack, route and Access application.
