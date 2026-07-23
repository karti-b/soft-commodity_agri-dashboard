/* FieldSignal data loader.
 *
 * Fetches data/snapshot.json (machine-refreshed) and content/narrative.json
 * (hand-maintained prose), then rebuilds the exact object shapes the render
 * functions in app.js already consume. Rendering code is unchanged.
 *
 * Falls back to data/fallback.js when fetch is unavailable — opening
 * index.html over file:// blocks fetch in Chrome, and the README promises
 * the page works with no server.
 */

const COLS = ["production", "prior", "imports", "use", "exports", "stocks"];

/* Deliberately `var`, not `let`. These bindings are consumed by app.js in a
 * separate <script> tag; `var` guarantees they land on window and resolve
 * across script boundaries, where top-level `let` is scope-fragile. */
var outlookData = {};
var families = {};
var commodities = {};
var snapshotMeta = {};
var revisions = [];

function hydrate(snapshot, narrative) {
  snapshotMeta = snapshot.meta || {};
  revisions = snapshot.revisions || [];

  outlookData = {};
  for (const [id, r] of Object.entries(snapshot.regions || {})) {
    outlookData[id] = {
      title: r.title,
      unit: (narrative.regions?.[id]?.unit) || "",
      crops: r.crops.map(c => {
        const crop = { name: c.name, value: c.value, prior: c.prior, unit: c.unit, icon: c.icon, route: c.route };
        if (typeof c.publishedChange === "number") crop.publishedChange = c.publishedChange;
        return crop;
      })
    };
  }

  families = {};
  for (const [id, f] of Object.entries(snapshot.families || {})) {
    const n = narrative.families?.[id] || {};
    families[id] = {
      title: f.title, value: f.value, change: f.change, tone: f.tone, children: f.children,
      kicker: n.kicker || "", headline: n.headline || f.title, summary: n.summary || "",
      facts: n.facts || [], source: n.source || "#", sourceLabel: n.sourceLabel || "Source"
    };
  }

  commodities = {};
  for (const [id, c] of Object.entries(snapshot.commodities || {})) {
    const n = narrative.commodities?.[id] || {};
    const notes = n.notes || {};
    commodities[id] = {
      title: c.title, family: c.family, unit: c.unit,
      kicker: n.kicker || "BALANCE SHEET", status: n.status || "", summary: n.summary || "",
      metrics: (c.metrics || []).map(m => [m.label, m.value, m.delta]),
      countries: c.countries.map(row => [...COLS.map(k => row[k]), notes[row.name] || ""]
        .reduce((acc, v) => (acc.push(v), acc), [row.name])),
      drivers: (n.drivers || []).map(d => [d.tone, d.title, d.body]),
      source: n.source || "#", source2: n.source2 || undefined, sourceLabel: n.sourceLabel || "Source"
    };
  }
}

async function loadJSON(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  try {
    const [snapshot, narrative] = await Promise.all([
      loadJSON("data/snapshot.json"),
      loadJSON("content/narrative.json")
    ]);
    hydrate(snapshot, narrative);
    return "network";
  } catch (err) {
    if (window.__FIELDSIGNAL_FALLBACK__) {
      const fb = window.__FIELDSIGNAL_FALLBACK__;
      hydrate(fb.snapshot, fb.narrative);
      console.warn("FieldSignal: using embedded fallback data —", err.message);
      return "fallback";
    }
    throw err;
  }
}

/* ---- freshness -------------------------------------------------------- */

function daysSince(iso) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

function freshnessState() {
  const age = daysSince(snapshotMeta.generated_at);
  const next = snapshotMeta.release?.next;
  const overdue = next && new Date(next) < new Date();
  if (age === null) return { level: "unknown", text: "Snapshot date unavailable" };
  if (overdue) return { level: "stale", text: `Scheduled release ${next} has passed; snapshot is ${age} days old` };
  if (age > 45) return { level: "stale", text: `Snapshot is ${age} days old` };
  if (age > 35) return { level: "aging", text: `Snapshot is ${age} days old` };
  return { level: "current", text: `Updated ${age === 0 ? "today" : age === 1 ? "yesterday" : `${age} days ago`}` };
}

function renderFreshness(mode) {
  const el = document.querySelector(".status");
  if (!el) return;
  const f = freshnessState();
  el.dataset.level = f.level;
  el.innerHTML = `<i></i> ${f.text}${mode === "fallback" ? " · offline copy" : ""}`;
  el.title = `Source: ${(snapshotMeta.sources || []).join(", ")} · generated ${snapshotMeta.generated_at || "unknown"}`;
}

function renderRevisions() {
  const host = document.querySelector("#revisionPanel");
  if (!host) return;
  if (!revisions.length) {
    host.innerHTML = `<p class="revision-empty">No material changes versus the previous release.</p>`;
    return;
  }
  host.innerHTML = revisions.slice(0, 8).map(r => `
    <div class="revision-row">
      <span class="revision-key">${r.commodity} · ${r.country}</span>
      <span class="revision-field">${r.field}</span>
      <span class="revision-move ${r.delta >= 0 ? "positive-text" : "negative-text"}">
        ${r.prev} → ${r.curr} (${r.pct >= 0 ? "+" : ""}${r.pct.toFixed(1)}%)
      </span>
    </div>`).join("");
}
