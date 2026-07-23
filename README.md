# FieldSignal harvest dashboard

Source-led global harvest outlook. Balance-sheet figures refresh automatically
from USDA PSD Online; interpretation stays hand-written.

## Running it

Open `index.html`. No build step, no package dependencies.

Over `file://` the page uses the embedded snapshot in `data/fallback.js` and
labels itself "offline copy" — Chrome blocks `fetch` on local files. Served over
HTTP (`python -m http.server`, GitHub Pages, any static host) it reads
`data/snapshot.json` and `content/narrative.json` directly.

## Layout

```
index.html            page structure
styles.css            visual design, dark theme
loader.js             fetches JSON, hydrates the render layer, freshness logic
app.js                routing, chart, DOM rendering  (no data in this file)

data/snapshot.json    MACHINE-WRITTEN. Balance sheets + revisions. Do not hand-edit.
data/fallback.js      generated mirror of the above for file:// use
data/archive/         one snapshot per refresh, for revision history

content/narrative.json  HUMAN-WRITTEN. Summaries, driver cards, country notes,
                        source labels. The ingest never touches this file.

ingest/psd_fetch.py      pulls PSD Online, normalises, diffs, fails closed
ingest/config.json       commodity codes, country lists, sanity thresholds
ingest/make_fallback.py  regenerates data/fallback.js

.github/workflows/refresh.yml   scheduled refresh
```

The split between `snapshot.json` and `narrative.json` is the point of the whole
design: numbers move monthly and can be automated; prose cannot, and should
never be overwritten by a script.

## Setting up the refresh

1. Request a PSD Online API key at <https://apps.fas.usda.gov/opendataweb/>.
2. Add it as a repository secret named `PSD_API_KEY`.
3. Verify the config resolves against the live lookups before trusting it:

   ```
   export PSD_API_KEY=...
   pip install -r ingest/requirements.txt
   python ingest/psd_fetch.py --verify-codes
   python ingest/psd_fetch.py --dry-run
   ```

   The commodity codes in `config.json` are a starting point. `--verify-codes`
   checks each one against the live commodity list and exits non-zero on any
   mismatch. Do this before the first scheduled run.

4. Enable Actions. The workflow runs daily at 17:30 UTC and commits only when
   `data/` actually changes. WASDE lands around the 9th–12th at 12:00 ET, but
   off-calendar revisions happen, so a daily no-op run is cheaper than getting
   the calendar wrong.

Attribute IDs are resolved at runtime from the API's own lookup endpoint rather
than hardcoded. PSD attribute IDs differ across commodity groups; hardcoding
them is the most likely cause of a silently wrong dashboard.

## Failure behaviour

The ingest fails closed. If any of these trip, it exits non-zero, leaves the
previous `snapshot.json` untouched, and opens a GitHub issue:

- fewer than 9 commodities returned rows
- any commodity missing its World row
- any year-on-year production move above 60% — this catches the classic bug,
  since PSD ships values in 1000 MT and a missing divide-by-1000 shows up as a
  100,000% move rather than as plausible-looking numbers

A stale dashboard is recoverable. A confidently wrong one is not. The page shows
its own age in the status pill and turns amber past 35 days, red past 45 or once
a scheduled release date has passed with no update.

## Revisions

Each run diffs against the previous snapshot and writes the largest changes into
`snapshot.json` under `revisions`, surfaced in the "What changed since last
month" section. For a monthly forecast series the revision usually carries more
information than the level.

Full history lives in `data/archive/` — one file per refresh, so you can
reconstruct the revision path of any series over time.

## Coverage

Automated from PSD Online: all eleven commodity balance sheets — production,
imports, domestic use, exports, ending stocks, by country, for the current and
prior marketing year.

Not automated, and hand-maintained in `content/narrative.json`:

- All narrative text: family summaries, driver cards, country notes.
- JRC MARS crop-condition commentary — published as PDF bulletins only.
- FAO AMIS context — PDF only.
- European Commission Short-term Outlook figures — PDF/XLSX, no API.

On that last point: PSD reports the European Union as a country, so the EU
balance sheets *can* be automated. Doing so changes their meaning — EC and USDA
use different crop, marketing-year and aggregate definitions, and
`DATA_SOURCES.md` warns against mixing them. Sourcing the EU tab from PSD makes
the whole dashboard internally consistent and removes that footgun, at the cost
of losing the EC's own published view, which the European trade watches for
policy reasons. `config.json` includes European Union rows on that basis; if you
want the EC view back, keep it as a clearly separate, manually updated panel.

## Data notes

See `DATA_SOURCES.md` for definitions, calculations and the source ledger.

This is an independent compilation of public official forecasts. Not an official
government product, and not a trading recommendation.
