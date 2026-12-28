# Dashboard Plugin for Super Productivity

A lightweight dashboard plugin for [Super Productivity](https://super-productivity.com) that visualizes time tracked, completed tasks, overdue items, and project breakdowns within a user-defined date range.

---

## Features

- Selectable date ranges: past week, current month, year, or custom range
- **Dashboard** — key metrics (time tracked, tasks completed, overdue, late), daily trend bar chart, and project/tag breakdown pie chart
- **Detailed List** — sortable table of every time entry with project, task, duration, and status
- **By Project / Tag** — drill into any project or tag for dedicated stats, a daily trend chart, and a filtered task list. Pick several tags to see the tasks that carry all of them, or any of them
- **Heatmap** — a year of work at a glance: a calendar grid of tracked time, completions, overdue or late work, the same broken out per project, tag, task or habit, plus a weekday × hour punchcard of when things actually get finished
- **Habits** (off by default; turn it on in Settings › Appearance) — your repeating tasks as habits: a day grid of done and missed days, current and best streaks, and each habit's completion rate week by week
- Live updates whenever task data changes in Super Productivity
- Adapts to light and dark themes automatically
- Follows Super Productivity's language setting (see [Translations](#translations))
- **Settings** — a gear in the tab bar opens seven panels of configuration (below)

---

## Settings

Changes apply immediately; there is no Save. Everything is stored in one browser entry you can
export, import, or reset from Settings › Advanced.

| Section | What you can change |
| --- | --- |
| **General** | Start of week, date format, time format (`3h 45m` / `3.75h` / `225m`), working days, hide non-working days from charts |
| **Defaults** | What each control shows on open — remember the last value, or pin a fixed one: period, opening tab, chart metrics, table sort, project/tag split, heatmap split and measure |
| **Data & Filtering** | Include archived tasks, exclude projects or tags, count the running timer, list subtasks as rows, minimum entry length, how undated tasks count toward overdue, hide empty projects/tags |
| **Appearance** | Theme override, chart palette (incl. colourblind-safe), bar-chart grouping, "Other" grouping for small pie slices, density, which stat cards show, rows per page, the Habits tab |
| **Heatmap** | Span (the Heatmap tab keeps its own period), colour scale and number of steps, rows shown and their order, values printed in cells, the punchcard, what counts as a habit |
| **Goals** | Daily time target and daily task target (dashed line on the bar chart), weekly time target (progress bar on the Total Time card) |
| **Advanced** | Auto-refresh interval, release notes after an update, check for updates (opt-in, once a day via api.github.com), debug logging, export filename pattern, text-summary format (Slack / Markdown / CSV), export / import / reset |

Two of these are worth knowing about even if you change nothing else: **Include archived tasks** is
the biggest speed-up available on a vault with a long history, and everything under **Data &
Filtering** changes what the numbers mean, not just how they look.

---

## Preview

![Dashboard View](assets/dashboard.png)
*Dashboard with key metrics and charts.*

![Detailed List View](assets/detailed_list.png)
*Detailed list of individual time entries and task statuses.*

![By Project / Tag View](assets/drilldown.png)
*Drill-down view showing stats, daily trend, and tasks for a selected project or tag.*

![Heatmap View](assets/heatmap.png)
*Twelve months of tracked time, with coverage and streaks, above a punchcard of when tasks get completed.*

---

## Translations

The dashboard uses Super Productivity's built-in plugin translations, so it follows the language
you've chosen in Super Productivity. Task, project and tag names are never translated, and CSV
exports keep English column names so spreadsheets and scripts that read them don't break.

Available in **English**, **French** (`fr`), **Spanish** (`es`) and **Simplified Chinese** (`zh`). Any other
language shows the dashboard in English.

**Adding a language** needs no code changes:

1. Copy `sp-dashboard/i18n/en.json` to `sp-dashboard/i18n/<code>.json`, where `<code>` is one of
   [Super Productivity's language codes](https://github.com/super-productivity/super-productivity/blob/master/packages/plugin-dev/PLUGIN_I18N.md#supported-languages)
   in lowercase (`zh` for Simplified Chinese, `pt-br`, `zh-tw`, …).
2. Translate the values, not the keys. Keep every `{{placeholder}}` exactly as it is.
3. Entries with `one` / `other` are plural forms. Add whichever forms your language uses
   (`zero`, `one`, `two`, `few`, `many`, `other`) — see
   [CLDR plural rules](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html).
4. Add the code to `"languages"` under `"i18n"` in `sp-dashboard/manifest.json.template`.
5. Run `npm test`.

Anything left untranslated shows in English. Weekday and month names come from your system's
locale data, so they need no translation.

---

## Installation

Requires **Super Productivity 20.0.0 or later**. Earlier versions reject the plugin
(they cap a plugin's page at 100 KB); for those, use [v1.6.0](https://github.com/ahanel13/sp-dashboard/releases/tag/v1.6.0).

1. Download `sp-dashboard.zip` from the latest [Release](https://github.com/ahanel13/sp-dashboard/releases)
2. Open Super Productivity
3. Go to **Settings → Plugins**
4. Click **Load Plugin from Folder** and select the zip file
5. The plugin activates automatically

---

## Issues & Feedback

File a bug or feature request on the [GitHub repository](https://github.com/ahanel13/sp-dashboard). Screenshots and reproduction steps are always appreciated.

---

## License

MIT © 2026 Douglas Cooper, Anthony Hanel — see [LICENSE](LICENSE) for full text.
