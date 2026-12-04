#!/usr/bin/env python3
"""
Zero-dependency Single Source of Truth (SSOT) validator for shared/ artifacts.

Validates:
  1. shared/terminology/drug_catalog.v1.json (77 active ConMeds w/ RxCUI & TC aliases + 2 exclusions)
  2. shared/terminology/lexicon_and_ct.v1.json (CDISC CT, PO != NG separation, Taiwan OTC guardrails, NegEx v2)
  3. shared/contracts/golden_reconciliation_suite.v1.json (schema, >=50 vectors, live terminology/dose/freq parity)
  4. Strict repo guardrails: zero API keys, zero raw PhysioNet archives, zero banned TC terminology.
"""

from __future__ import annotations

import json
import os
import re
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHARED_DIR = os.path.join(REPO_ROOT, "shared")
CATALOG_PATH = os.path.join(SHARED_DIR, "terminology", "drug_catalog.v1.json")
LEXICON_PATH = os.path.join(SHARED_DIR, "terminology", "lexicon_and_ct.v1.json")
GOLDEN_PATH = os.path.join(SHARED_DIR, "contracts", "golden_reconciliation_suite.v1.json")

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
API_KEY_RE = re.compile(r"(AIza[0-9A-Za-z\-_]{35}|sk-[a-zA-Z0-9]{20,})")


def _fail(errors: list[str]) -> int:
    print("SSOT VALIDATION FAILED:")
    for err in errors:
        print(f"  - {err}")
    return 1


def validate_drug_catalog(errors: list[str]) -> dict:
    with open(CATALOG_PATH, encoding="utf-8") as f:
        data = json.load(f)

    if data.get("schema_version") != "1.0.0":
        errors.append(f"drug_catalog.v1.json: unexpected schema_version={data.get('schema_version')!r}")

    entries = data.get("entries")
    if not isinstance(entries, list):
        errors.append("drug_catalog.v1.json: missing 'entries' list")
        return data

    active = [e for e in entries if not e.get("is_non_conmed", False)]
    excluded = [e for e in entries if e.get("is_non_conmed", False)]
    if len(active) != 77:
        errors.append(f"drug_catalog.v1.json: expected 77 active entries, got {len(active)}")
    if len(excluded) != 2:
        errors.append(f"drug_catalog.v1.json: expected 2 non-ConMed exclusions, got {len(excluded)}")

    seen_cmdecod: set[str] = set()
    alias_owner: dict[str, str] = {}

    for idx, entry in enumerate(entries):
        cmdecod = str(entry.get("cmdecod") or "").strip()
        if not cmdecod:
            errors.append(f"drug_catalog entry #{idx}: empty cmdecod")
            continue
        if cmdecod in seen_cmdecod:
            errors.append(f"drug_catalog duplicate cmdecod: {cmdecod}")
        seen_cmdecod.add(cmdecod)

        for req in ("atc_code", "atc_class", "atc_class_zh", "default_indication", "aliases"):
            if not entry.get(req):
                errors.append(f"drug_catalog[{cmdecod}]: missing required field '{req}'")

        is_non_cm = bool(entry.get("is_non_conmed", False))
        rxcui = entry.get("rxcui")
        if is_non_cm:
            if rxcui is not None:
                errors.append(f"drug_catalog[{cmdecod}]: non-ConMed exclusion must have rxcui=null")
        else:
            if not isinstance(rxcui, str) or not rxcui.isdigit():
                errors.append(f"drug_catalog[{cmdecod}]: active entry must have numeric string rxcui, got {rxcui!r}")
            tty = entry.get("rxcui_tty")
            if tty not in ("IN", "MIN"):
                errors.append(f"drug_catalog[{cmdecod}]: rxcui_tty must be 'IN' or 'MIN', got {tty!r}")
            if not any(CJK_RE.search(a) for a in entry.get("aliases", [])):
                errors.append(f"drug_catalog[{cmdecod}]: active entry missing Traditional Chinese alias")

        for alias in entry.get("aliases", []):
            low = alias.strip().lower()
            if not low:
                errors.append(f"drug_catalog[{cmdecod}]: blank alias")
                continue
            prev_owner = alias_owner.get(low)
            if prev_owner and prev_owner != cmdecod:
                errors.append(f"drug_catalog alias collision: {low!r} in both {prev_owner} and {cmdecod}")
            alias_owner[low] = cmdecod

    return data


def validate_lexicon(errors: list[str]) -> dict:
    with open(LEXICON_PATH, encoding="utf-8") as f:
        lex = json.load(f)

    if lex.get("schema_version") != "1.0.0":
        errors.append(f"lexicon_and_ct.v1.json: unexpected schema_version={lex.get('schema_version')!r}")

    route = lex.get("route", {})
    if route.get("po_ng_formally_separated") is not True:
        errors.append("lexicon_and_ct.v1.json: route.po_ng_formally_separated must be true")

    groups = route.get("route_groups", {})
    po_members = set(groups.get("PO", []))
    ng_members = set(groups.get("NG", []))
    if not po_members or not ng_members:
        errors.append("lexicon_and_ct.v1.json: PO and NG route_groups must both be non-empty")
    if po_members & ng_members:
        errors.append(f"lexicon_and_ct.v1.json: PO and NG route_groups overlap: {po_members & ng_members}")
    if "NG" in po_members or "PO" in ng_members:
        errors.append("lexicon_and_ct.v1.json: PO != NG separation violated")

    cdisc_route = route.get("cdisc_route_ct", {})
    if cdisc_route.get("PO") != "ORAL" or cdisc_route.get("NG") != "NASOGASTRIC":
        errors.append("lexicon_and_ct.v1.json: CDISC CMROUTE must map PO->ORAL and NG->NASOGASTRIC")

    guard = lex.get("combo_and_otc_guardrails", {})
    otc = guard.get("taiwan_otc_combo_guardrails", [])
    if len(otc) < 10:
        errors.append(f"lexicon_and_ct.v1.json: expected >=10 Taiwan OTC guardrails, got {len(otc)}")

    for pat_key in (
        "admixture_vehicle_pattern",
        "standalone_diluent_pattern",
        "large_volume_fluid_pattern",
        "ophthalmic_otic_pattern",
        "topical_form_pattern",
    ):
        pat = guard.get(pat_key)
        if not pat:
            errors.append(f"lexicon_and_ct.v1.json: missing regex '{pat_key}'")
        else:
            try:
                re.compile(pat, re.IGNORECASE)
            except re.error as exc:
                errors.append(f"lexicon_and_ct.v1.json: invalid regex '{pat_key}': {exc}")

    negex = lex.get("negex_v2", {})
    for item in negex.get("pseudo_negations", []):
        try:
            re.compile(item["pattern"], re.IGNORECASE)
        except (KeyError, TypeError, re.error) as exc:
            errors.append(f"lexicon_and_ct.v1.json: invalid pseudo_negation pattern {item!r}: {exc}")
    for pat in negex.get("postfix_prefix_patterns", []):
        try:
            re.compile(pat, re.IGNORECASE)
        except re.error as exc:
            errors.append(f"lexicon_and_ct.v1.json: invalid postfix_prefix_pattern {pat!r}: {exc}")

    return lex


def validate_golden_suite(errors: list[str]) -> dict:
    with open(GOLDEN_PATH, encoding="utf-8") as f:
        suite = json.load(f)

    if suite.get("schema_version") != "1.0.0":
        errors.append(f"golden_reconciliation_suite.v1.json: unexpected schema_version={suite.get('schema_version')!r}")

    sections = [
        "terminology_vectors",
        "dose_parser_vectors",
        "frequency_parser_vectors",
        "date_parser_vectors",
        "negex_vectors",
        "reconciliation_vectors",
    ]
    seen_ids: set[str] = set()
    total = 0
    for sec in sections:
        vecs = suite.get(sec)
        if not isinstance(vecs, list) or len(vecs) == 0:
            errors.append(f"golden_reconciliation_suite.v1.json: section '{sec}' missing or empty")
            continue
        for v in vecs:
            vid = v.get("id")
            if not vid:
                errors.append(f"golden_reconciliation_suite.v1.json: vector missing 'id' in {sec}")
            elif vid in seen_ids:
                errors.append(f"golden_reconciliation_suite.v1.json: duplicate vector id '{vid}'")
            else:
                seen_ids.add(vid)
            total += 1

    if total < 50:
        errors.append(f"golden_reconciliation_suite.v1.json: expected >=50 golden vectors, got {total}")

    # Live-verify terminology, dose, and frequency vectors against ml_pipeline/drug_dictionary.py
    sys.path.insert(0, os.path.join(REPO_ROOT, "ml_pipeline"))
    from drug_dictionary import parse_dose, parse_frequency, standardize_drug

    for v in suite.get("terminology_vectors", []):
        inp = v["input"]
        exp = v["expected"]
        got = standardize_drug(inp["raw_name"], route=inp.get("route", ""))
        for key in ("cmdecod", "atc_code", "rxcui", "is_mapped", "is_non_conmed"):
            if key in exp and got.get(key) != exp[key]:
                errors.append(
                    f"Golden terminology [{v['id']}] {key}: expected {exp[key]!r}, got {got.get(key)!r} (input={inp!r})"
                )

    for v in suite.get("dose_parser_vectors", []):
        got_val, got_unit = parse_dose(v["input"])
        exp = v["expected"]
        if got_val != exp["value"] or got_unit != exp["unit"]:
            errors.append(
                f"Golden dose [{v['id']}]: expected ({exp['value']!r}, {exp['unit']!r}), got ({got_val!r}, {got_unit!r})"
            )

    for v in suite.get("frequency_parser_vectors", []):
        got = parse_frequency(v["input"])
        exp = v["expected"]
        for key in ("base_code", "is_prn", "is_stat"):
            if got.get(key) != exp[key]:
                errors.append(f"Golden freq [{v['id']}] {key}: expected {exp[key]!r}, got {got.get(key)!r}")
        if exp["daily_multiplier"] is None:
            if got["daily_multiplier"] is not None:
                errors.append(f"Golden freq [{v['id']}] daily_multiplier: expected None, got {got['daily_multiplier']!r}")
        else:
            if got["daily_multiplier"] is None or abs(got["daily_multiplier"] - exp["daily_multiplier"]) > 1e-4:
                errors.append(
                    f"Golden freq [{v['id']}] daily_multiplier: expected {exp['daily_multiplier']!r}, got {got['daily_multiplier']!r}"
                )

    return suite


def validate_repo_guardrails(lex: dict, errors: list[str]) -> None:
    banned_terms: list[str] = lex.get("banned_tc_terms", [])
    scan_roots = ["shared", "scripts", "experiments", "ml_pipeline", "web/src", "docs"]
    exempt_for_banned = {
        os.path.normpath(LEXICON_PATH),
        os.path.normpath(os.path.abspath(__file__)),
    }

    for rel_root in scan_roots:
        abs_root = os.path.join(REPO_ROOT, rel_root)
        if not os.path.exists(abs_root):
            continue
        for dirpath, dirnames, filenames in os.walk(abs_root):
            dirnames[:] = [d for d in dirnames if d not in ("node_modules", "__pycache__", "dist", ".git")]
            for fn in filenames:
                fpath = os.path.normpath(os.path.join(dirpath, fn))
                if fn.endswith((".zip", ".csv.gz")) or fn.startswith("CONCEPT"):
                    errors.append(f"Forbidden raw archive/Athena file in repo: {os.path.relpath(fpath, REPO_ROOT)}")
                    continue
                if not fn.endswith((".py", ".ts", ".tsx", ".json", ".md", ".yml", ".yaml")):
                    continue
                with open(fpath, encoding="utf-8", errors="replace") as f:
                    content = f.read()
                if API_KEY_RE.search(content):
                    errors.append(f"Potential API key pattern found in {os.path.relpath(fpath, REPO_ROOT)}")
                if fpath not in exempt_for_banned:
                    for term in banned_terms:
                        if term in content:
                            errors.append(
                                f"Banned TC term {term!r} found in {os.path.relpath(fpath, REPO_ROOT)}"
                            )


def main() -> int:
    errors: list[str] = []
    catalog = validate_drug_catalog(errors)
    lex = validate_lexicon(errors)
    suite = validate_golden_suite(errors)
    validate_repo_guardrails(lex, errors)

    if errors:
        return _fail(errors)

    counts = {k: len(suite.get(k, [])) for k in (
        "terminology_vectors",
        "dose_parser_vectors",
        "frequency_parser_vectors",
        "date_parser_vectors",
        "negex_vectors",
        "reconciliation_vectors",
    )}
    print(
        f"SSOT VALIDATION PASSED: "
        f"drug_catalog={len(catalog['entries'])} (77 active w/ RxCUI & TC aliases + 2 exclusions), "
        f"PO!=NG verified, golden_vectors={sum(counts.values())} {counts}, "
        f"0 API keys, 0 banned TC terms."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
