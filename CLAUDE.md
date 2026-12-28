# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm test                  # Run tests once (Vitest + JSDOM)
npm run test:watch        # Run tests in watch mode
npm run test:coverage     # Generate v8 coverage report
npm run check:syntax      # Validate JS syntax via Acorn (extracts <script> from index.html)
npm run i18n:sync         # Copy i18n/en.json into the I18N_EN block of index.html (i18n:check to verify)
npm run build:min         # Minify HTML/CSS/JS into build/sp-dashboard/
npm run screenshot        # Regenerate assets/ screenshots via Puppeteer
make build                # Full plugin build → sp-dashboard.zip
make release-check        # Verify prerequisites before releasing (clean state, tag, gh CLI)
make release              # Tag, push, create GitHub release (requires clean git state + gh CLI)
make clean                # Remove generated files
```

To run a single test: `npx vitest run --reporter=verbose tests/index.test.js -t "test name pattern"`

The `gh` CLI lives at **`/home/anthony/bin/gh`**, which is not on `PATH` in a non-login shell —
invoke it by full path (`/home/anthony/bin/gh pr view 16`) or `gh` will come back "command not
found" and PR-scoped work will silently fall back to the local working tree.

## Architecture

This is a **Super Productivity plugin** — a sandboxed iframe widget. All UI logic must live in `sp-dashboard/index.html` as a self-contained file (embedded CSS + JS, no external runtime dependencies).

### Two-file plugin model

- **`sp-dashboard/plugin.js`** — runs in the host app context. Registers the ACTION hook with `PluginAPI.registerHook` and posts `SP_STATE_CHANGED` (with the tag list) to the iframe. This is the only bridge between the host app and the UI. The hook fires for *every* Redux action, including one per second from a running timer, so the post is debounced (`QUIET_MS`, capped by `MAX_WAIT_MS` so a running timer still gets through) and skipped entirely while the dashboard is closed. Never forward actions one for one: each message costs the iframe a full reread.
- **`sp-dashboard/index.html`** — runs in an isolated iframe. Receives `SP_STATE_CHANGED` messages and pulls fresh data via `PluginAPI.getTasks()` / `getArchivedTasks()` / `getAllProjects()`. All rendering, state, and logic lives here. `pullDataFromSP()` runs one reread at a time; triggers that land mid-read collapse into a single follow-up read (`pullOnce()` is the read itself).

Available PluginAPI methods (beyond data fetching): `showSnack({ msg, ico })` for toast notifications. Settings live in `localStorage`, not the host's synced storage.

### Data flow inside index.html

```
postMessage → loadData() → PluginAPI calls → cachedTasks / cachedProjects
  → processData(tasks, projects, dateRange) → metrics object
    → updateDashboardUI()   (stat cards)
    → updateBarChart()      (weekly time, CSS flex bars)
    → updatePieChart()      (project breakdown, CSS conic-gradient)
    → renderTable()         (detailed entries, sortable)
```

`processData()` is the core aggregation function. It deduplicates active + archived tasks (Map by ID, active takes precedence), filters by date range, and computes: time spent, completion counts, overdue/late flags, per-day breakdowns, and per-project summaries.

### Two aggregation passes, one set of rules

`buildTaskContext(tasks, projects, tags)` owns everything that decides **what counts** —
exclusions, `minEntryMs`, the subtask double-counting rule, `projectNameOf` / `tagNamesOf`. Both
`processData()` and the heatmap run off it, and `processData` stashes the context it built in
`latestTaskContext` so the heatmap renders from exactly the same tasks rather than re-reading the
caches (they diverge whenever `processData` is called with an explicit task list).

If either pass re-implemented a filtering rule, the heatmap would quietly disagree with the stat
card six inches above it. A test asserts `buildHeatmapSeries({dim:'total', metric:'time'})` equals
`processData(...).totalTimeSpent` over the same range. Do not remove it.

### By Project / Tag with several tags

Tag mode picks any number of tags (`currentDrillTags`, matched **All** or **Any**, #35). The
combination is summed from `metrics.taskStats`, one entry per task holding the same figures the
tag maps hold per tag, never by adding up `tagData` / `tagCompletedData` …: a task with two picked
tags would count twice. `drillSelection()` is the one read path for the stat cards, chart, table,
CSV and text summary. A test asserts that a single tag reads exactly what the per-tag maps say,
so the two can't drift.

### Settings

All user configuration lives in **one** `localStorage` key, `sp-dashboard-settings`, holding a
JSON blob with a `schemaVersion`. Nothing else in `index.html` touches `localStorage`.

```
DEFAULT_SETTINGS          → the complete key list; also the type contract
SETTING_OPTIONS           → legal values + labels for every enumerated setting
SETTING_RANGES / _ITEMS   → bounds for free-form numbers; legal array members
readStoredSettings()      → parse + migrate legacy keys + coerce against defaults
getSetting(key)           → the only read path
setSetting(key, value)    → write + persist + applySettings()
rememberSetting(key, val) → record a dashboard control's last value (no re-render)
applySettings()           → applyAppearance + restartLiveUpdate + processData + re-render panel
```

**Adding a setting** — all four steps, in this order:

1. A key in `DEFAULT_SETTINGS` (this is the type contract).
2. If it is enumerated, its values in `SETTING_OPTIONS`; if it is a free-form number, its bounds in
   `SETTING_RANGES`; if it is an array, its legal members in `SETTING_ITEMS`.
3. A row in `SETTINGS_SECTIONS` whose control references `SETTING_OPTIONS.<key>` — never an inline
   option list, or the UI and the validator will drift.
4. A `getSetting()` read at the point of use. No HTML edit; the modal is generated.

Control types: `select`, `seg`, `radio`, `checks`, `toggle`, `days`, `chips`, `number`, `text`,
`swatches`.

**Validation is not optional.** `coerceSetting` checks the *value*, not just its type: an enumerated
setting must name one of its options, a number is clamped, array members are filtered, and unknown
keys are dropped. Skipping step 2 leaves a setting that accepts anything a JSON file contains —
which is how a bad `tabPinned` used to throw inside `switchTab()` during init and take the whole
dashboard down with it. A test walks every control in `SETTINGS_SECTIONS` and imports each of its
options, so a setting wired up without step 2 will fail the suite.

Prefer allowlists throughout: name what is permitted rather than what is forbidden. The guards here
all follow that shape, including the CSV export, which leaves a cell bare only when it opens with a
letter or digit rather than stripping a known-bad set of formula characters.

- The nine pre-settings keys (`sp-dashboard-date-preset`, `-pie-dim`, …) are folded in once on
  first load via `LEGACY_KEY_MAP`, then deleted.
- **Remember vs pin**: controls in Settings › Defaults have a `*Mode` / `*Pinned` / `*Last` triple,
  resolved by `resolveDefault()`. `remember` replays `*Last`; `pin` always uses `*Pinned`. The
  `*Last` keys are validated too — several of them reach the same code paths as their `*Pinned` twin.
- Settings deliberately live in a modal, **not** a tab: the tab bar feeds Share / Print /
  Copy-image, and settings must never appear in an exported report.

**Adding a tab** touches more than `TAB_IDS`: `getActiveViewNode()` carries a *second* hardcoded
list (miss it and every export silently reports the Dashboard), plus `tabPinned` in
`SETTING_OPTIONS`, `tabLast` in `SETTING_LAST_VALUES`, a branch in `buildCsvSummary` and
`buildTextSummary`, and the `@media print` rules.

### Untrusted input

Three things arriving from outside are treated as hostile, and each has regression tests:

- **Imported settings files** — see validation above.
- **`postMessage` into the iframe** — only `window.parent` is accepted, mirroring the sender check
  `plugin.js` performs in the other direction (`isOwnPluginWindow`). Anything sharing the host page,
  including another installed plugin, can otherwise reach this frame. Incoming tags are rebuilt into
  a clean list rather than assigned wholesale.
- **Task, project and tag names** — host data that may contain markup. Anything data-derived reaching
  `innerHTML` goes through `escapeHtml()`; prefer `textContent` where possible.

### Translations

UI text lives in `sp-dashboard/i18n/en.json` (nested `UPPER_SNAKE` keys), served through Super
Productivity's plugin i18n (`PluginAPI.translate` / `getCurrentLanguage` / the `languageChange` hook).

```
i18n/en.json              → source of truth; other languages are i18n/<code>.json + manifest "languages"
I18N_EN (index.html)      → generated copy of en.json, between I18N_EN:BEGIN / I18N_EN:END markers
loadTranslations()        → fetches every key once from the host into a cache (async in the iframe)
t(key, params)            → the only read path; sync; {{params}}; plurals via KEY.one / KEY.other + Intl.PluralRules
tEn(key, params)          → English regardless of language: CSV headings and export filenames only
applyStaticTranslations() → rewrites [data-i18n] / [data-i18n-title] / [data-i18n-aria-label] markup
weekdayName / monthName   → Intl, not translation files
entityLabel(name)         → display name for the internal UNCATEGORIZED / UNTAGGED buckets
```

- **New UI text = a key in `en.json`, then `npm run i18n:sync`.** Never a bare string. Static markup
  gets `data-i18n="KEY"` *and* its English text (a test checks the two match); dynamic text uses `t()`.
  `make build` fails if `index.html` is out of sync.
- **Always update every language file when you add or change a string.** A new or reworded key in
  `en.json` gets its translation in every other `i18n/<code>.json` in the same change (currently
  `es.json`, `fr.json` and `zh.json`), with the same `{{placeholders}}` and plural forms. The host would
  fall back to English, but `es`, `fr` and `zh` are held to "translates every string" and fail the suite on a
  missing key. A reworded English string needs its translations reworded too: the test can't catch
  a translation that is stale.
- Settings labels are keys too: `labelKey` / `hintKey` / `subKey` / `unitKey` on `SETTINGS_SECTIONS`,
  and `sOpt(value, key, params)` in `SETTING_OPTIONS`. `sRaw` is for literal labels (format examples,
  product names), `sDay` for weekdays.
- Never translate task, project or tag names, and never translate the `Uncategorized` / `Untagged`
  bucket names inside the metrics: they are map keys and are stored in `excludedProjects` /
  `excludedTags`. Translate at display time with `entityLabel()`. Heatmap rows work the same way:
  the series keeps English labels ("All work", "Other (N)") for the CSV and the cache, and
  `hmRowLabel()` translates them where they are drawn.
- Translations are host data: anything reaching `innerHTML` goes through `escapeHtml()`.
- Tests fail on a key used but missing from `en.json`, a key in `en.json` that nothing uses, and any
  raw `SOME.KEY` visible in the settings modal.

### Debug logging

Every diagnostic goes through `debugLog()` / `debugWarn()`, gated on the `debugLogging` setting and
**off by default**. Do not add a bare `console.log` — the per-task diagnostics fire once per task per
refresh. Genuine error paths still use `console.warn` / `console.error` unconditionally.

### Update notices

Two things, both outside every view node so no export includes them:

- **What's new popup** (`#whats-new-overlay`, `openWhatsNew()`): on the first open after an update,
  a modal with *this release's* notes. `noteRunningVersion()` compares `PLUGIN_VERSION` with
  `lastSeenVersion`. An install with settings but no `lastSeenVersion` counts as an update, because
  it came from a version older than the notice. A fresh install shows nothing. The popup also
  carries two checkboxes that apply as they change:
  - **Don't show release notes after updates**, which clears `whatsNewPopup` (also in Settings ›
    Advanced).
  - **The update check**, worded from where the user stands when the popup opens: "Check GitHub…"
    if `updateCheck` is off, "Keep checking GitHub…" if it's on. Each release re-asks the opt-in
    rather than leaving it buried in Settings. The label does not change while they toggle.
- **Available banner** (`#update-notice`): `checkForUpdate()` is opt-in (`updateCheck`, off by
  default), at most once a day, and the attempt is recorded *before* the request so being offline
  doesn't retry on every open. It must go through `PluginAPI.request`, never `fetch`: the
  manifest's `http` + `allowedHosts: ["api.github.com"]` + `dataSharing` is what lets the host
  enforce the single host and show it on the plugin card. Only a `tag_name` that passes `isVersion`
  is kept, and the link is built from that version, never taken from the response.

The popup's notes **ship inside the plugin** (`WHATS_NEW_NOTES` → `WHATS_NEW.NOTES.*` in the i18n
files). They are never fetched, because the popup appears before the user has agreed to any
network access. Only the current release's notes ship, and `openWhatsNew` refuses any other
version rather than describe the wrong release.

**Skipped releases.** An install can jump several releases (1.7.0 → 1.15.0), and would then never
see the notes in between. Ordinary notes are fine to lose, and the popup links to every release
since the old version (`skippedReleases`, more than one minor line back). Notes the user has to
*act on* are not: they go in `UPGRADE_NOTICES` (`since`, optional `affectsFrom`, key under
`WHATS_NEW.NOTICES.*`), which is never cleared. `openWhatsNew(version, from)` lists the notices
introduced after `from` under "Also since <from>"; an unknown `from` (an install older than
`lastSeenVersion`) gets all of them. A test checks every notice is translated.

`PLUGIN_VERSION` is the literal `'{{VERSION}}'` in source. `scripts/minify.sh` stamps it from
`package.json` and refuses to build without exactly one placeholder. Because the placeholder isn't
a version, nothing fires under file:// or in tests, so tests pass versions in explicitly (one runs a
stamped copy through the real bootstrap). `lastSeenVersion` / `updateLatest` / `updateDismissed` /
`updateCheckedAt` are `DEVICE_STATE_KEYS`: they describe this install rather than a preference, so
import and reset skip them.

### Releasing: update the What's new

**Every version bump rewrites the What's new popup.** In the same change that bumps `package.json`:

1. Set `WHATS_NEW_VERSION` in `index.html` to the new version, without any prerelease suffix (an
   rc shows its release's notes). A test fails if it doesn't match `package.json`.
2. Replace the `WHATS_NEW.NOTES.*` keys in `en.json` with this release's notes and update
   `WHATS_NEW_NOTES` to list them. Drop the previous release's keys; the unused-key test enforces
   it. Write for users, not reviewers: what they can now do, what changed, what was fixed. A few
   short bullets, no PR titles, no `chore:` items, and nothing users can't see.
   If a note asks users to do something (check a setting, re-pick a value), also add it to
   `UPGRADE_NOTICES` under `WHATS_NEW.NOTICES.*`, so anyone who skips this release still sees it.
   Never remove a notice when its release is replaced.
3. Translate the notes into every language file (see Translations), then `npm run i18n:sync`.

The popup links to `releases/tag/v<version>` for the full notes, so the GitHub release needs the
same user-facing notes too. `make release` creates it with a generic line plus `--generate-notes`
(a PR list), so straight after it run
`/home/anthony/bin/gh release edit v<version> --notes-file <notes.md>`, keeping the generated list
underneath as a "Changes for contributors" section.

Each release also needs a Super Productivity catalog PR (`src/assets/community-plugins.json` in
super-productivity/super-productivity) that bumps `release.version`, `downloadUrl` and `sha256`.
Without it the in-app **Update** button never appears. Never re-upload or replace a release's zip
once it's listed, or its checksum stops matching and **Install** refuses it.

### Mock data fallback

If `PluginAPI` is unavailable (standalone file:// development), a 500ms timeout injects mock data so the full UI renders without the host app. Two layers: a handful of hand-written tasks in the 2026-02-17 – 02-22 window that the dashboard/list/drilldown screenshots are built around, and a deterministically generated ~11 months of history behind them so the heatmap has something to draw. The generated history skips that window and finishes every task it opens, so it cannot move the numbers the other screenshots assert.

### Charts

No charting library. Bar chart uses CSS flexbox with `height` set as a percentage of max value; it automatically buckets data when the date range exceeds 30 days. Pie/donut chart is an SVG whose slices are `stroke-dasharray` arcs on one circle — it used to be a `conic-gradient` background, and was rewritten because print engines drop backgrounds.

### Heatmap

A fourth tab. Three grid shapes over one engine:

```
buildHeatmapSeries(ctx, {dim, metric, from, to, maxRows, rowSort})
  → renderCalendarHeatmap()   dim 'total'  — weeks × weekdays
  → renderMatrixHeatmap()     otherwise    — entities × day buckets
buildPunchcard(ctx, from, to) → renderPunchcard()  — weekday × hour
```

- **It walks entries, not the day cross-product.** `processData` is O(tasks × days), which is fine
  over a week and wasteful over a year. `buildHeatmapSeries` iterates each task's own
  `timeSpentOnDay` keys instead, and memoises on `(dataVersion, dim, metric, from, to, …)`.
- **It keeps its own range** (`heatmapSpan`, default 365 days). The header period defaults to
  *Today*, and a calendar heatmap of one day is a single square. `heatmapSpan: 0` opts back in.
  The calendar also rebuilds a dense day axis: `hideNonWorkingDays` deletes days from the metrics
  range, and a calendar with weekends removed stops lining up week to week.
- **Cells are `<rect fill="#rrggbb">` with a `<title>` child**, never `<div>` + `background-color`.
  Print engines drop backgrounds (see the pie chart), and `<title>` is a native tooltip and an
  accessible name for free. This applies to the *legend* swatches too. A `<title>` must be its
  target's *first child*, so a row label's tooltip hangs off a wrapping `<g>` — nesting it inside
  the `<text>` folds it into the label's own `textContent`.
- **Bin the values you actually paint.** A matrix column covers a week on a long span
  (`heatmapColumnStep` / `bucketRowCells`, used by both the renderer and the threshold calculation).
  Deriving thresholds from single days and then painting week totals puts ~90% of cells in the top
  bucket and flattens the grid to one colour; a test asserts no single fill exceeds 60% of the grid.
- **Ramps hang off the existing `palette` setting** (`HEATMAP_RAMPS`, light and dark authored
  separately — inverting one into the other produces mud). `isLightSurface()` measures the body's
  computed background rather than assuming. `beforeprint` flips `heatmapForceLight` and repaints;
  that is only correct because the print block names `body.force-dark` explicitly, otherwise a
  pinned dark theme wins on specificity.
- **Binning is the difference between a useful heatmap and a decorative one.** Quantile is the
  default; linear against the max collapses under a single long day. `computeBinEdges` returns
  however many edges survive de-duplication — ties are dropped rather than padded — so the ramp is
  sampled to `edges.length + 1`, not to the requested bucket count. Zero is never a colour bucket:
  a day with four minutes and a day with nothing must look different.
- **`metric: 'overdue'` is a flow, not the bar chart's stock.** It is placed once, on the task's due
  day; the bar chart carries an overdue task forward onto every day it stays open. The option label
  says so. `HEATMAP_METRIC_OPTIONS` is deliberately separate from `METRIC_OPTIONS` for this reason.
- **Habits are repeating tasks.** Super Productivity has no habit entity; `habitKeyOf` groups on
  `repeatCfgId` when the host sends it and falls back to normalised titles when it doesn't
  (`habitSource`). The field is not in the documented plugin payload, so it is feature-detected.

### Habits tab

A fifth tab, **off by default** (`habitsTab`, Settings › Appearance). `tabEnabled()` makes
`switchTab` treat it as missing while it's off, so a pinned or remembered `habits` opening tab
falls back to Dashboard, and `applyHabitsTab()` (from `applySettings`) hides the button and
leaves the tab if it's switched off while open.

```
buildHabits(ctx, {today, weeks}) → renderHabits()   rows: day grid + streak / best / completed
                                                    card: weekly completion rate of the picked habit
```

- **Same habits as the heatmap.** `habitKeyOf` / `habitSource` group the occurrences; a
  title-grouped habit needs four days, a repeat-id one two, or every one-off task would be listed.
- **Super Productivity sends no schedule.** A habit's scheduled weekdays are inferred from its
  last 26 weeks (any weekday holding at least 30% of the busiest weekday's occurrences). A scheduled
  day with nothing completed is a miss whether the host kept an open occurrence or created none.
  Today is "due", never a miss. A habit with nothing for 14 days has stopped: no misses after it.
- An occurrence belongs to its due day (`getDueBounds`), else its done day, else `created`.
- Drawn as SVG `<rect>` with `<title>` like the heatmap (prints, and names every cell). Missed
  is its own colour, not `HEATMAP_EMPTY`, which is meant to recede.

Tracked time is **day-granular** (`timeSpentOnDay: {'2026-02-22': ms}`). There is no hour-of-day
signal for it anywhere in the payload — the punchcard is completions only, from the `doneOn` epoch.

### Layout

There is no page header: the title is a screen-reader-only `<h1>` (on screen it would repeat the
first tab's label), and the Period controls sit in the tab bar's `.tab-tools`. The bar uses
`flex-wrap: wrap-reverse`, so on a narrow window the tools wrap onto a row *above* the tabs and the
active tab's underline stays on the bar's bottom border.

`#period-range` beside the Period select shows the dates the period covers (`formatDateRange`,
Intl `formatRange`). Every preset ends *today*, which is what made "This Week" confusing (#19).
It reads `metrics.rangeFrom` / `rangeTo`, the period as picked, *before* `hideNonWorkingDays`
trims it, and so does `getRangeLabel()` (print header, export filenames, summaries). It is hidden
for Custom, whose pickers already show the dates.

- **Width and height are separate axes.** `max-width` breakpoints (900 / 560) decide what
  reflows; `max-height` breakpoints (820 / 640) trim vertical padding and chart height. All of them
  are `@media screen and (…)` so print keeps its own layout. Don't drop the `screen`: a printed
  page is ~750 CSS px wide and would pick up the narrow-window rules.
- **Size by the box, not the window, where the box varies.** `.view-content` is a size container
  (the four-card stat rows go 4 → 2 → 1 off it), and each `.chart-card` is one for the pie.
- **The bar chart has no pixel constants.** Its height comes from CSS (`.chart-container`), and
  `renderGenericBarChart` places bars, grid lines and the goal line as fractions of it
  (`yAt()`), so a breakpoint that changes the height needs no JS.
- Phone-sized layouts are out of scope (issue #25).

### Theming

All colors are CSS custom properties (`--bg`, `--text-color`, `--c-primary`, etc.). Dark mode is toggled by `.dark-theme` on `<body>` — mirroring the host app's class injection.

### Build pipeline

`make build` runs: template substitution on `manifest.json.template` (injects VERSION/DESCRIPTION) → `scripts/minify.sh` (stamps `PLUGIN_VERSION`, then html-minifier-terser) → zip packaging. Version is the single source of truth in `package.json`.

## Testing

Tests live in `tests/index.test.js` and use Vitest with a JSDOM environment. The test harness sets `document.documentElement.innerHTML = html`, then executes the `<script>` block via `new Function()` — this means **any function you want to test must be explicitly assigned to `window`** inside the script (e.g. `window.processData = processData`). Mock `PluginAPI` is injected via `global.PluginAPI` before each test.

## Key constraints

- Keep `index.html` self-contained — no `import` statements, no external CDN links, no `require()`.
- All user-visible strings in the UI must be sanitized before insertion into the DOM (use `textContent`, not `innerHTML`, for any data-derived content).
- All user-visible strings come from `i18n/en.json` via `t()` — see Translations above.
- Plugin permissions are declared in `manifest.json.template` and list exactly the PluginAPI calls the plugin makes. SP 20 enforces only `http`, `nodeExecution` and `deleteProject`; the rest are shown on the plugin card as-is, so an unused one misleads users and a missing one hides a call. Keep the list in step with the code (a test checks it). `http` exists only for the opt-in update check (see Update notices). Any new host must be added to both `allowedHosts` and `dataSharing`, or SP 20 rejects the manifest.
