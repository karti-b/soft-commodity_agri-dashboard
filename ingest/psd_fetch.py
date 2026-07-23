#!/usr/bin/env python3
"""
Pull USDA PSD Online balance sheets and emit data/snapshot.json.

Design rules:
  * Resolve commodity codes and attribute IDs against the live lookup endpoints.
    PSD attribute IDs are not stable across commodity groups, so hardcoding them
    is the single most likely cause of a silently wrong dashboard.
  * Fail closed. If anything looks implausible, exit non-zero and leave the
    previous snapshot in place. A stale dashboard is recoverable; a confidently
    wrong one is not.
  * Diff against the previous snapshot and record revisions. For a monthly
    forecast series the revision is usually more informative than the level.

Usage:
    export PSD_API_KEY=...
    python psd_fetch.py --out ../data/snapshot.json
    python psd_fetch.py --verify-codes      # check config against live lookups
    python psd_fetch.py --dry-run           # fetch and report, write nothing
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import pathlib
import shutil
import sys
import time
from typing import Any

import requests

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
CONFIG = json.loads((HERE / "config.json").read_text())
API_KEY = os.environ.get("PSD_API_KEY", "")
TIMEOUT = 60
RETRIES = 4


class IngestError(RuntimeError):
    pass


# --------------------------------------------------------------------------
# transport
# --------------------------------------------------------------------------

def get(path: str, **params) -> Any:
    """GET with backoff. PSD rate-limits aggressively during WASDE week."""
    if not API_KEY:
        raise IngestError("PSD_API_KEY is not set")
    url = f"{CONFIG['api_base']}/{path.lstrip('/')}"
    headers = {"Accept": "application/json", "API_KEY": API_KEY}
    last = None
    for attempt in range(RETRIES):
        try:
            r = requests.get(url, headers=headers, params=params, timeout=TIMEOUT)
            if r.status_code == 429:
                time.sleep(2 ** attempt * 5)
                continue
            r.raise_for_status()
            return r.json()
        except requests.RequestException as exc:
            last = exc
            time.sleep(2 ** attempt * 2)
    raise IngestError(f"GET {url} failed after {RETRIES} attempts: {last}")


# --------------------------------------------------------------------------
# lookups — resolve names to IDs rather than trusting the config's numbers
# --------------------------------------------------------------------------

def load_lookups(refresh: bool = False) -> dict:
    cache = HERE / "lookups.json"
    if cache.exists() and not refresh:
        age = time.time() - cache.stat().st_mtime
        if age < 60 * 60 * 24 * 30:
            return json.loads(cache.read_text())

    lookups = {
        "commodities": get("CommodityData/GetCommodities"),
        "countries": get("CommodityData/GetCountries"),
        "units": get("CommodityData/GetUnitsOfMeasure"),
    }
    cache.write_text(json.dumps(lookups, indent=1))
    return lookups


def attribute_map(commodity_code: str) -> dict[str, int]:
    """Map our field names -> PSD attribute IDs for one commodity."""
    rows = get(f"CommodityAttribute/GetCommodityAttributesByCommodity/commodityCode/{commodity_code}")
    by_name = {}
    for row in rows:
        name = (row.get("attributeName") or row.get("AttributeName") or "").strip()
        aid = row.get("attributeId") or row.get("AttributeId")
        if name and aid is not None:
            by_name[name.lower()] = int(aid)

    resolved, missing = {}, []
    for field, psd_name in CONFIG["attributes"].items():
        aid = by_name.get(psd_name.lower())
        if aid is None:
            # PSD sometimes prefixes with "Total " (e.g. "Total Domestic Consumption")
            aid = by_name.get(f"total {psd_name}".lower())
        if aid is None:
            missing.append(psd_name)
        else:
            resolved[field] = aid
    if missing:
        raise IngestError(
            f"commodity {commodity_code}: no attribute matched {missing}. "
            f"Available: {sorted(by_name)[:20]}"
        )
    return resolved


def verify_codes() -> int:
    lookups = load_lookups(refresh=True)
    live = {}
    for row in lookups["commodities"]:
        code = str(row.get("commodityCode") or row.get("CommodityCode") or "").strip()
        name = (row.get("commodityName") or row.get("CommodityName") or "").strip()
        if code:
            live[code] = name

    bad = 0
    for key, spec in CONFIG["commodities"].items():
        actual = live.get(spec["code"])
        if actual is None:
            print(f"  MISSING  {key:11s} code {spec['code']} not in PSD")
            bad += 1
        elif actual.lower() != spec["name"].lower():
            print(f"  MISMATCH {key:11s} config={spec['name']!r} live={actual!r}")
            bad += 1
        else:
            print(f"  ok       {key:11s} {actual}")
    return bad


# --------------------------------------------------------------------------
# fetch + normalise
# --------------------------------------------------------------------------

def fetch_commodity(key: str, spec: dict, year: int) -> dict[str, dict[str, float]]:
    """Return {country_name: {field: value}} for one commodity and year."""
    attrs = attribute_map(spec["code"])
    inverse = {v: k for k, v in attrs.items()}
    wanted = set(CONFIG["countries"][key])

    rows = get(
        "CommodityData/GetCommodityDataByYear",
        commodityCode=spec["code"],
        marketYear=year,
    )

    out: dict[str, dict[str, float]] = {}
    for row in rows:
        country = (row.get("countryName") or row.get("CountryName") or "").strip()
        if country not in wanted:
            continue
        aid = row.get("attributeId") or row.get("AttributeId")
        field = inverse.get(int(aid)) if aid is not None else None
        if field is None:
            continue
        val = row.get("value") if "value" in row else row.get("Value")
        if val is None:
            continue
        out.setdefault(country, {})[field] = float(val) / 1000.0  # PSD ships 1000 MT

    return out


def build_commodities() -> dict:
    my, py = CONFIG["marketing_year"], CONFIG["prior_year"]
    result = {}

    for key, spec in CONFIG["commodities"].items():
        print(f"  fetching {key} ({spec['name']})...", flush=True)
        cur = fetch_commodity(key, spec, my)
        prev = fetch_commodity(key, spec, py)

        rows = []
        for country in CONFIG["countries"][key]:
            c = cur.get(country)
            if not c or "production" not in c:
                print(f"    skip {country}: no production value")
                continue
            row = {"name": country, "production": round(c["production"], 2)}
            p = prev.get(country, {})
            row["prior"] = round(p["production"], 2) if "production" in p else None
            for field in ("imports", "use", "exports", "stocks"):
                row[field] = round(c[field], 2) if field in c else None
            rows.append(row)

        result[key] = {
            "title": spec["name"],
            "family": spec["family"],
            "unit": spec["unit"],
            "countries": rows,
        }
    return result


# --------------------------------------------------------------------------
# sanity gate — the part that stops a bad release reaching the page
# --------------------------------------------------------------------------

def sanity_check(commodities: dict) -> list[str]:
    s = CONFIG["sanity"]
    problems = []

    present = [k for k, v in commodities.items() if v["countries"]]
    if len(present) < s["min_commodities_present"]:
        problems.append(f"only {len(present)} commodities returned rows (need {s['min_commodities_present']})")

    for key, c in commodities.items():
        names = [r["name"] for r in c["countries"]]
        if len(names) < s["min_rows_per_commodity"]:
            problems.append(f"{key}: only {len(names)} rows")
        if s["require_world_row"] and "World" not in names:
            problems.append(f"{key}: no World row")

        for r in c["countries"]:
            if r.get("prior"):
                move = abs(r["production"] - r["prior"]) / r["prior"] * 100
                if move > s["max_yoy_move_pct"]:
                    problems.append(
                        f"{key}/{r['name']}: YoY move {move:.0f}% exceeds {s['max_yoy_move_pct']}% "
                        f"({r['prior']} -> {r['production']}) — check units or a country redefinition"
                    )
    return problems


# --------------------------------------------------------------------------
# revisions — diff this release against the last one
# --------------------------------------------------------------------------

def diff_revisions(new: dict, old_path: pathlib.Path) -> list[dict]:
    if not old_path.exists():
        return []
    old = json.loads(old_path.read_text()).get("commodities", {})
    revisions = []

    for key, c in new.items():
        prev_rows = {r["name"]: r for r in old.get(key, {}).get("countries", [])}
        for row in c["countries"]:
            was = prev_rows.get(row["name"])
            if not was:
                continue
            for field in ("production", "use", "exports", "stocks"):
                a, b = was.get(field), row.get(field)
                if a is None or b is None or a == 0:
                    continue
                delta = b - a
                if abs(delta) / abs(a) < 0.001:
                    continue
                revisions.append({
                    "commodity": key,
                    "country": row["name"],
                    "field": field,
                    "prev": a,
                    "curr": b,
                    "delta": round(delta, 2),
                    "pct": round(delta / a * 100, 2),
                })

    revisions.sort(key=lambda r: abs(r["pct"]), reverse=True)
    return revisions[:40]


# --------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "data" / "snapshot.json"))
    ap.add_argument("--verify-codes", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    if args.verify_codes:
        bad = verify_codes()
        print(f"\n{bad} problem(s)")
        return 1 if bad else 0

    out_path = pathlib.Path(args.out)
    print("resolving lookups...")
    load_lookups()

    print("fetching balance sheets...")
    commodities = build_commodities()

    problems = sanity_check(commodities)
    if problems:
        print("\nSANITY CHECK FAILED — previous snapshot left untouched:", file=sys.stderr)
        for p in problems:
            print(f"  - {p}", file=sys.stderr)
        return 2

    revisions = diff_revisions(commodities, out_path)

    prior_meta = {}
    if out_path.exists():
        prior_meta = json.loads(out_path.read_text()).get("meta", {})

    snapshot = {
        "meta": {
            "schema_version": 1,
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "generated_by": "psd_fetch",
            "marketing_year": f"{CONFIG['marketing_year']}/{str(CONFIG['marketing_year'] + 1)[-2:]}",
            "prior_year": f"{CONFIG['prior_year']}/{str(CONFIG['prior_year'] + 1)[-2:]}",
            "release": prior_meta.get("release", {}),
            "sources": ["USDA FAS PSD Online"],
            "complete": True,
        },
        # regions and families are derived downstream or hand-maintained;
        # carry the previous block through so the page keeps rendering.
        "regions": json.loads(out_path.read_text()).get("regions", {}) if out_path.exists() else {},
        "families": json.loads(out_path.read_text()).get("families", {}) if out_path.exists() else {},
        "commodities": commodities,
        "revisions": revisions,
    }

    if args.dry_run:
        print(json.dumps(snapshot["meta"], indent=2))
        print(f"{len(revisions)} revisions, {sum(len(c['countries']) for c in commodities.values())} rows")
        return 0

    if out_path.exists():
        stamp = dt.date.today().isoformat()
        archive = out_path.parent / "archive" / f"snapshot-{stamp}.json"
        archive.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_path, archive)

    out_path.write_text(json.dumps(snapshot, indent=1))
    print(f"wrote {out_path} — {len(revisions)} revisions recorded")
    return 0


if __name__ == "__main__":
    sys.exit(main())
