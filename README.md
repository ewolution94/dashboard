# Dashboard

The owner's control center for every app: their settings, their layout and the family's defaults,
changed in one place instead of in code. At dashboard.ewolution.cloud, behind Cloudflare Access
(`plans/dashboard.md` in the workspace has the phases; until Phase 4 no app announces itself yet).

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
the landing ◀─GET /v1/resolved/landing─ │              │
            ──GET /ewo.config.json────▶ └──────────────┘
              (Dashboard reads it)
```

Two listeners. The public one (`PORT`, 8080) serves the page and its API (`/api/state`,
`/api/history`, `PUT /api/values/<scope>/<key>`, `POST /api/revert/<id>`, `PUT` and `DELETE
/api/drafts/<id>`, `DELETE /api/apps/<slug>`); every request needs a valid Cloudflare Access token, and a change needs
`Sec-Fetch-Site: same-origin` and a JSON body. The internal one (`INTERNAL_PORT`, 8081) is for the
apps on the NAS's Docker network only: an app announces its manifest and polls its values with an
ETag, and Atrium reads a draft for its preview (`GET /v1/draft/<slug>/<id>`).

**Drafts.** The wall editor collects changes until Apply (`src/lib/drafts.svelte.ts`) and keeps a
copy of the draft on the server under a random 128-bit id, replaced a moment after each change and
dropped with Apply or Discard (a day untouched and it's gone too). A catalogue entry with `preview`
(Atrium's `https://apps.ewolution.cloud/?draft={id}`) gets a "Preview on …" button in the Apply bar;
the app shows the draft to its signed-in owner and follows each change. A draft is checked like a
value but is never one: no revision, nothing reaches `/v1/config`.

- `server/dashboard.mjs`: the rules. Manifests are checked with Folio's `config-core` (a bad
  setting is dropped and listed, the rest kept); a value equal to what the app gets anyway is stored
  as nothing set; `since` (the setting's revision) refuses a change made on a stale page (409); a
  fixed setting refuses every value; a setting no longer in the manifest can still be cleared;
  revert is refused when the old value no longer fits.
- `server/store.mjs`: `node:sqlite` (WAL): apps and their manifests, values per scope (`family` or
  an app's slug), revisions. A snapshot of the values every night at 03:30 in `/data/snapshots`
  (the last 30).
- `server/catalog.json`: the apps Dashboard knows (name, host, group), so the overview lists them
  before they announce anything. An app that announces itself without an entry gets a row under
  "Other", by its slug. Once it's renamed or retired, its page offers Forget: allowed only while it
  isn't in the catalogue, holds no values here and hasn't asked for them for two minutes (a running
  app asks every 15 s, and Dashboard waits two minutes after its own start). Its manifest and drafts
  go, its revisions stay, and it's back if it ever announces again. An app with no server to announce from (the landing: Caddy and
  files) has a `manifest` URL there instead.
- `server/manifests.mjs`: reads those manifests at start and every ten minutes (30 s after a failed
  read), and announces each one that changed; a failed read keeps the last. The landing then asks
  `/v1/resolved/landing` for its values, checked and resolved here (Caddy can't).
- What an app gets: fixed > set for the app > the app's own default > set for the family >
  built-in. Folio's `config-server` resolves it in the app (and keeps the last answer when
  Dashboard is down); `config-client` reads it in the page.
- The page (`src/`): Svelte 5. `lib/data.svelte.ts` holds the state from `/api/state`; a control
  shows its change at once, the change goes out one request per setting at a time (the latest
  kept), and a refusal puts the server's value back with a toast.

## Feedback

The Feedback page (`/feedback`) lists the bugs and ideas people send from the feedback button in the
apps (`plans/feedback.md` in the workspace). The button is `<ewo-feedback>`, built from
`widget/feedback.ts` (Folio's `<ewo-sheet>` inside) into `dist/widget/feedback.js` by `npm run build`.
Every app relays two things on its own origin, so no app's CSP changes and no app vendors anything new:

- `GET /_f` (what the pages load; `/_f.js` answers the same) → `GET /v1/feedback.js` on the apps' port: the
  script, with an ETag and `no-cache`. Without the `.js` Cloudflare leaves `no-cache` alone; on `/_f.js` it
  makes browsers keep the script for four hours.
- `POST /_f` → `POST /v1/feedback` with `X-Site: <slug>` and `X-Client: <a salted hash of the IP>`;
  the app caps the body and rate-limits too. The recipe is the workspace's `add-feedback` skill.

The intake takes only catalogue apps, 16 KB bodies, five reports per sender in ten minutes, 200 per
app and 1,000 in all per day, and drops a report whose hidden field is filled. It keeps the text, an
optional way to reach the sender and the page's context (path without keys or query, viewport,
language, theme, a coarse browser name, recent script errors); never an IP or user agent. Closed
items go 180 days after they were closed. Feedback isn't in the nightly snapshot.

**Where the button shows.** An app that relays the button has `"feedback": true` in `catalog.json`.
Its page, `/feedback/button` (linked from the Feedback page's header, so the inbox stays the inbox),
has a switch per app, on by default; the apps without the button are one greyed line at the end.
Off (`PUT /api/feedback/button/<slug>`, the `feedback_off` table) does two things: the script the apps
relay carries that app's host (the server writes the list over the placeholder `__EWO_FEEDBACK_OFF__`,
and the ETag follows), so the widget never defines `<ewo-feedback>` there and the app's
`.feedback:has(ewo-feedback:not(:defined))` hides the row on the next page load; and the intake refuses
that app's reports (403 `off`). No app changes. A page already open keeps its button until it reloads.

**What the rows say** is the same in every app, a short sentence or two each, two lines on a phone (the user, 2026-12-23). The rest, what
goes out with feedback and with an error, sits behind the round i beside "Feedback", in a popover. An app
with more to say about its own data puts it there: `<ewo-feedback><p slot="info">…</p></ewo-feedback>`,
as Fundus and Linea do; without the script those words show as plain text.

**The owner's own words** (`server/texts.mjs`). The same page has a field per row and language for that line
(`PUT /api/texts/<row>`, up to 120 characters). Only what differs from the default (`widget/row-texts.ts`) is
kept, in `row_texts`; the server writes it over `__EWO_TEXTS__`, so it shows in every app on its next page
load, without a release. Emptied, the default is back. What the i says isn't among them: it has to match what
the code really sends.

**The coffee row** (`server/coffee.mjs`; `plans/coffee.md` in the workspace). The same page has a second
switch per app, off by default, and one field for the page it leads to (`PUT /api/coffee/<slug>`,
`PUT /api/coffee`; https only). The widget then draws "Buy me a coffee" under the Feedback row, a plain
link in the app's own tokens, with the imprint's link under it; nothing loads from the payment service.
The server writes the address and the hosts over `__EWO_COFFEE__`. It shows with
Feedback off too, and nowhere while the address is empty. An app with an imprint link of its own beside
the button puts `no-imprint` on `<ewo-feedback>`.

## Errors

Script errors from the apps' pages (`plans/error-inbox.md` in the workspace), through the same script
and path as feedback, so no app's forwarder changes: the widget posts a batch to `/_f` with
`kind: "errors"`, and `/v1/feedback` hands that kind to `server/errors.mjs`.

- **Caught in the widget** (`widget/capture.ts`), only where the app's reports are on: `error`,
  `unhandledrejection`, Vite's `vite:preloadError` (a chunk that didn't load; WebKit fires no rejection
  for a failed `import()`) and the page's own scripts and stylesheets that didn't load. Left out:
  extensions, the empty cross-origin "Script error.", ResizeObserver's loop notices, anything once the
  page is being left. One batch per page per ten minutes, the first four seconds after the first error,
  never while the feedback sheet is open; repeats counted, 20 distinct at most, under 15 KB. The build is
  the hash in the page's module script's name. The Feedback row gets a third line saying errors go to
  the owner, only where reports are on. `tests/capture.test.mjs` runs its pure parts in Node.

- **Scrubbed before anything else:** a URL's query and hash, e-mail addresses, numbers of five digits or
  more and key-like runs (16+ of `[\w~.%-]`, the `cleanPath` rule; an identifier like
  `addEventListener` stays) become `…`; 300 characters at most.
- **Grouped** by app, scrubbed message and the top frame from the app's own scripts, by file (Vite's
  build hash dropped) and function (a minified name of three letters or fewer left out), never line: a
  rebuild doesn't split a group. Statuses: new, seen, fixed, ignored, and regressed, a fixed group seen
  again from a version it wasn't seen in before the fix. Ignored keeps counting, without details.
- **Kept per occurrence:** the message, the app's own frames (others as "extension" or "other
  origin"), the path through `cleanPath`, version, a coarse browser, viewport, language, online, how
  long the page was open. No IP, no user agent. Tables `error_groups`, `error_occurrences`.
- **Limits:** 20 errors a batch, three batches per sender in ten minutes, 500 occurrences per app a
  day (counts keep rising, details stop), 100 new groups per app a day. Occurrences go after 30 days, a
  group 90 days after its last one (nightly). Not in the nightly snapshot.
- **The switch:** on per app with the feedback script, `PUT /api/errors/reports/<slug>` `{ on }` (the
  `errors_switch` table); without a choice there, the catalogue's `"errors": true` says on (the rollout
  sets it app by app: Pitcher alone since 2026-12-07, the pilot week; Fundus has `"errors": false`). The script carries the hosts where reports are on
  over the placeholder `__EWO_ERRORS_ON__`; anything but a list (as in `vite dev`) means off. Off
  refuses the app's batches (403 `off`).
- **The Errors page** (`src/components/Errors.svelte`, the sidebar counts new and regressed): the
  deploys first, each with its release notes, a verdict (came back, n new, clean) and the app's errors
  the day before → since; clicking one filters the groups to those that began within a day after it.
  Then the groups (status, app, message, its own top frame, seven days of counts), filtered by status,
  time and text. A group opens in place: what happened in one sentence, a chart by quarter hour around
  its deploy (or by three hours over the week), the stack, the last occurrences, the facts, a bug report
  of the same app whose error lines carry the message, status and note. "Copy for a session" puts the
  groups shown on the clipboard as Markdown. "Ignore messages like this" ignores every group of the app
  with that message and the ones still to come (`error_ignores`). `/errors/reports` holds the switches.
- **Deploys from Census** (`server/deploys.mjs`): `GET /v1/deploys?since=` on Census's internal port
  (`DASHBOARD_CENSUS`), read every five minutes; without Census the page shows none.
- **What's new** (`server/notes.mjs`, `src/components/WhatsNew.svelte`, `plans/whats-new.md` in the
  workspace): the release notes the landing's What's new page shows, from `GET /v1/notes` on Census's
  internal port; Hide, Show, Reword and As shipped go to `PUT /v1/notes`. Census keeps the notes and
  the corrections and applies them itself, so the deploy message and the Errors page quote each note as
  it shipped. Nothing is kept here; Census down, the page says so. `npm run mock` has a stand-in, or a
  real Census with `DASHBOARD_CENSUS`.
- **Update notices** (`server/notices.mjs`, `widget/notice.ts`, `src/components/Notices.svelte`,
  `plans/update-notices.md` in the workspace): a banner or a dialog an app shows once after an update.
  Written on the What's new page (or started from a note with Tell visitors), in English and
  optionally German, with an optional button to a page of the app. The app's live notice, the newest
  not taken back, for 30 days, is written into the script over `__EWO_NOTICES__` under the app's host;
  only apps with `"notices"` in the catalogue are in there: `true`, or `"start"` for a game, whose notice
  shows on its start page only (path `/`, no hash). Any app can hold one back with `data-notice-wait` on
  `<html>`; a banner that's up then goes, and comes back later unless it had been read. The device
  decides: `localStorage['ewo-notice']` is the time up to which it's told, set to now on a first visit
  (a page load the app's service worker didn't answer), so newcomers see none. It waits for a calm page
  (loaded, visible, splash gone, no dialog, nobody typing); a banner counts as read after five seconds.
  Nothing is sent back. The button fires a cancelable `ewo-notice-open` on the document (`{ href }`)
  for an app that routes in the page. API: `GET`/`POST /api/notices`, `PUT`/`DELETE /api/notices/<id>`,
  `POST /api/notices/<id>/end`.
  **The words come with the release**: an app's `ewo.config.json` may carry `notices`, up to 20 drafts of
  `{ note, title: { en, de }, body: { en?, de }, href? }`, `note` being the commit's `Release-note:`
  sentence, letter for letter. The app announces them with its manifest when it starts; Tell visitors on
  that note then opens the form filled in, still to be sent by hand. A draft that can't be used is
  dropped with a line in the log.
  **Several notes as one notice**: Add to the notice on up to six notes of one app, then Write the
  notice, opens the form with one line per note (the draft's German where there is one, the note's own
  sentence or its rewording in English), a title both drafts share or "What's new in …", the dialog
  from three lines on, and the button's page only when the notes agree on one. Lines can be edited,
  removed, added and reordered (by the grip alone on a phone). Such a notice stores `lines` (2–6 of
  `{ en, de? }`, each up to 240 characters) instead of `body`, never both; a list of one is saved as a
  `body`. The script shows the lines as a short list, which scrolls inside a banner past 42 % of the
  screen.
- **Telegram** (`server/alerts.mjs`), through Census, which holds the bot: **each bug report or idea
  as it comes in** (`POST /v1/alerts/feedback`), and **the day's errors once in the evening**
  (`POST /v1/alerts/errors`, 19:00 local or `DASHBOARD_DIGEST_AT`) — every group that became new or
  came back that day, by app, each with the deploy it began within the hour after, where there was
  one. A group set to Seen, Fixed or Ignored before the evening stays out, and a quiet day sends
  nothing. Census down, or its Telegram unset: one log line, nothing retried — Dashboard has it all.
- The page's API: `GET /api/errors` (groups, each with its last 20 occurrences and hourly counts, the
  counts, and the deploys with `before` and `since`), `GET /api/errors/<id>` (times, facts, the matching
  bug), `PATCH /api/errors/<id>` `{ status?, note? }`, `POST /api/errors/<id>/ignore-like`;
  `/api/state` carries `errors` (counts) and `errorsOn`.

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
| `DASHBOARD_CENSUS` | `http://census:4901` | Census's internal port, for the deploys beside the errors; empty: none |
| `DASHBOARD_DIGEST_AT` | `19:00` | when the day's errors go out on Telegram, local time (`HH:MM`) |
| `DASHBOARD_MANIFESTS` | the catalogue's | `slug=url,…` in place of a catalogue `manifest` URL (a local landing, CI's smoke test) |

The browser tests are Folio's runner with this app's own cases in `tests/e2e/app.mjs`, local only, never
in CI; from `development/`:

```bash
node folio/e2e/run.mjs dashboard        # Chromium and WebKit, a seeded copy with stand-ins for Census and the landing
```

Dashboard is behind Cloudflare Access, and a login ends while a page is open. `src/lib/session.ts` then
loads the page anew, which leads to the login; with something unsaved on it, it says so and waits.

Folio's elements and helpers are vendored: in Folio, `npm run vendor -- dashboard`.

## Deploy (NAS)

A push to `release` is the whole deploy: `.github/workflows/docker-publish.yml` runs CI (typecheck,
tests, build, a smoke test of the production server), then publishes
`ghcr.io/ewolution94/dashboard:latest` (amd64 and arm64), and the shared Watchtower recreates the
container within a few minutes. `main` stays at the first commit.

The NAS runs `deploy/portainer-stack.yml` (never `docker-compose.yml`, which builds from source and
runs open):
- the page's port from the registry (`development/.claude/skills/portainer/ports.json`), reached
  only through dashboard.ewolution.cloud behind Cloudflare Access; the LAN port answers 403;
- the apps' port (8081) never published: the apps reach it over the `ewolution` network as
  `http://dashboard:8081`;
- `DASHBOARD_ACCESS_TEAM` in the stack file, `DASHBOARD_ACCESS_AUD` as a stack variable in Portainer
  (`cloudflare.mjs app dashboard` prints it);
- the `dashboard-data` volume at `/data`: the database and the nightly snapshots. Keep it.

Access lets the home-screen files through without a login ("Dashboard icons": `/icons/*`,
`/icon.svg`, `/manifest.webmanifest`, `/splash/*`); the server serves those before its own check
(`server/guard.mjs`). Not counted by Census and not on the landing: an owner tool.

## Project layout

```
server/      the production server (no dependencies): rules, store, both APIs, the Access check
src/         the page (Svelte 5): components/, lib/ (state, router, i18n, describe)
public/      boot.js (theme and splash before first paint), sw.js, the manifest, icons, splash
fixtures/    28 example manifests and an ops file, for npm run mock and the tests
vendor/ewo/  Folio's elements, tokens and config helpers (npm run vendor -- dashboard in Folio)
deploy/      the Portainer stack
```
