"""
Cross-language Python (conmed_engine) <-> TypeScript (web/src/domain) 100% Parity Verifier.

Zero third-party Python dependencies. Bundles & executes web/scripts/eval_golden_ts.ts via Vite's
existing esbuild binary + Node.js, evaluates the exact same 150 golden contract vectors and all
full longitudinal EHR patient cases in Python conmed_engine, and enforces 100% field-by-field parity.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from conmed_engine import (  # noqa: E402
    parse_dose,
    parse_frequency,
    parse_partial_or_full_date,
    reconcile_orders,
    scrub_negated_clauses,
    standardize_drug,
)

GOLDEN_PATH = os.path.join(REPO_ROOT, "shared", "contracts", "golden_reconciliation_suite.v1.json")
LONGITUDINAL_PATH = os.path.join(REPO_ROOT, "web", "src", "data", "longitudinalCases.json")
TS_HARNESS = os.path.join(REPO_ROOT, "web", "scripts", "eval_golden_ts.ts")
WEB_DIR = os.path.join(REPO_ROOT, "web")


def _project_reconciliation(res: dict) -> dict:
    return {
        "triage_counts": res["triage_counts"],
        "excluded_order_ids": [o["order_id"] for o in res["excluded_orders"]],
        "anomalies": [
            {
                "anomaly_id": a["anomaly_id"],
                "type": a["type"],
                "severity": a["severity"],
                "cmdecod": a["cmdecod"],
                "atc_code": a["atc_code"],
                "order_ids": a["order_ids"],
                "cross_brand_caught": a["cross_brand_caught"],
                "overlap_days": a["overlap_days"],
                "leftover_days": a["leftover_days"],
                "mpr": a["mpr"],
                "carryover_end_date": a["carryover_end_date"],
                "emar_contradicted": "CONTRADICTED" in str(a.get("summary_en", "")),
            }
            for a in res["anomalies"]
        ],
        "edc_proposals": [
            {
                "edc_id": r["edc_id"],
                "row_key": r["row_key"],
                "cmtrt": r["cmtrt"],
                "source_cmtrt_list": r["source_cmtrt_list"],
                "cmdecod": r["cmdecod"],
                "rxcui": r.get("rxcui"),
                "cmclascd": r["cmclascd"],
                "cmdose": r["cmdose"],
                "cmdose_num": r["cmdose_num"],
                "cmdosu": r["cmdosu"],
                "cmdosfrq": r["cmdosfrq"],
                "cmroute": r["cmroute"],
                "cmstdtc": r["cmstdtc"],
                "cmendtc": r["cmendtc"],
                "cmongo": r["cmongo"],
                "prior_to_trial_day1": r["prior_to_trial_day1"],
                "triage_category": r["triage_category"],
                "ctcae_grade": r["ctcae_grade"],
                "ctcae_term": r["ctcae_term"],
                "is_prohibited": bool(r.get("is_prohibited")),
                "sae_hospitalization_alert": bool(r.get("sae_hospitalization_alert")),
                "source_order_ids": r["source_order_ids"],
                "leftover_days": r["leftover_days"],
                "anomaly_ids": r["anomaly_ids"],
            }
            for r in res["edc_proposals"]
        ],
        "summary": res["summary"],
    }


def _eval_python(suite: dict, longitudinal_cases: list[dict]) -> dict:
    terminology = {}
    for v in suite["terminology_vectors"]:
        r = standardize_drug(v["input"]["raw_name"], route=v["input"].get("route", ""))
        terminology[v["id"]] = {
            "cmtrt": r["cmtrt"],
            "cmdecod": r["cmdecod"],
            "atc_code": r["atc_code"],
            "rxcui": r["rxcui"],
            "is_mapped": r["is_mapped"],
            "is_non_conmed": r["is_non_conmed"],
        }

    dose = {v["id"]: parse_dose(v["input"]) for v in suite["dose_parser_vectors"]}

    frequency = {}
    for v in suite["frequency_parser_vectors"]:
        f = parse_frequency(v["input"])
        frequency[v["id"]] = {
            "base_code": f["base_code"],
            "daily_multiplier": f["daily_multiplier"],
            "is_prn": f["is_prn"],
            "is_stat": f["is_stat"],
        }

    date = {}
    for v in suite["date_parser_vectors"]:
        p = parse_partial_or_full_date(v["input"])
        date[v["id"]] = {
            "valid": p["valid"],
            "iso_display": p["iso_display"],
            "sort_date": p["sort_date"],
            "is_partial": p["is_partial"],
        }

    negex = {v["id"]: scrub_negated_clauses(v["input"]) for v in suite["negex_vectors"]}

    reconciliation = {}
    for v in suite["reconciliation_vectors"]:
        res = reconcile_orders(
            v["orders"],
            trial_day1=v.get("trial_day1"),
            carryover_mode=v.get("carryover_mode", "carryover"),
            ehr=v.get("ehr_context"),
        )
        reconciliation[v["id"]] = _project_reconciliation(res)

    longitudinal = {}
    for case in longitudinal_cases:
        ehr = {
            "adt_transfers": case.get("adt_transfers", []),
            "emar_records": case.get("emar_records", []),
            "dispense_records": case.get("dispense_records", []),
            "diagnoses_icd10": case.get("diagnoses_icd10", []),
            "labs_vitals": case.get("labs_vitals", []),
            "procedures": case.get("procedures", []),
            "allergies": case.get("allergies", []),
            "protocol_config": case.get("protocol_config"),
        }
        for mode in ("carryover", "split"):
            res = reconcile_orders(
                case["orders"],
                trial_day1=case.get("trial_day1"),
                carryover_mode=mode,
                ehr=ehr,
            )
            longitudinal[f"{case['id']}__{mode}"] = _project_reconciliation(res)

    return {
        "terminology": terminology,
        "dose": dose,
        "frequency": frequency,
        "date": date,
        "negex": negex,
        "reconciliation": reconciliation,
        "longitudinal_cases": longitudinal,
    }


def _find_node_and_esbuild() -> tuple[str, str]:
    node = shutil.which("node") or os.path.expanduser("~/.local/node/bin/node")
    if not os.path.isfile(node):
        raise RuntimeError("Node.js binary not found on PATH or ~/.local/node/bin/node.")
    esbuild = os.path.join(WEB_DIR, "node_modules", ".bin", "esbuild")
    if not os.path.isfile(esbuild):
        raise RuntimeError("esbuild not found in web/node_modules/.bin/esbuild (run `cd web && npm ci`).")
    return node, esbuild


def _eval_typescript() -> dict:
    node, esbuild = _find_node_and_esbuild()
    with tempfile.TemporaryDirectory() as tmpdir:
        bundle_path = os.path.join(tmpdir, "eval_golden_ts.mjs")
        subprocess.run(
            [
                esbuild,
                TS_HARNESS,
                "--bundle",
                "--platform=node",
                "--format=esm",
                f"--tsconfig={os.path.join(WEB_DIR, 'tsconfig.json')}",
                f"--outfile={bundle_path}",
            ],
            cwd=WEB_DIR,
            check=True,
            capture_output=True,
            text=True,
        )
        run = subprocess.run(
            [node, bundle_path],
            cwd=WEB_DIR,
            check=True,
            capture_output=True,
            text=True,
        )
        return json.loads(run.stdout)


def _approx_equal(a, b, path: str, diffs: list[str]) -> None:
    if isinstance(a, bool) or isinstance(b, bool):
        if a is not b:
            diffs.append(f"{path}: py={a!r} != ts={b!r}")
        return
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        if abs(float(a) - float(b)) > 1e-4:
            diffs.append(f"{path}: py={a!r} != ts={b!r}")
        return
    if type(a) is not type(b):
        diffs.append(f"{path}: type mismatch py={a!r} != ts={b!r}")
        return
    if isinstance(a, dict):
        keys = sorted(set(a.keys()) | set(b.keys()))
        for k in keys:
            if k not in a or k not in b:
                diffs.append(f"{path}.{k}: missing key (in_py={k in a}, in_ts={k in b})")
            else:
                _approx_equal(a[k], b[k], f"{path}.{k}", diffs)
        return
    if isinstance(a, list):
        if len(a) != len(b):
            diffs.append(f"{path}: list length py={len(a)} != ts={len(b)}")
            return
        for idx, (xa, xb) in enumerate(zip(a, b)):
            _approx_equal(xa, xb, f"{path}[{idx}]", diffs)
        return
    if a != b:
        diffs.append(f"{path}: py={a!r} != ts={b!r}")


def _verify_expected_contracts(suite: dict, py_out: dict, diffs: list[str]) -> None:
    """Also verify Python conmed_engine meets every expected assertion in the 150-vector golden suite."""
    for v in suite["terminology_vectors"]:
        got = py_out["terminology"][v["id"]]
        for k, exp_v in v["expected"].items():
            if got.get(k) != exp_v:
                diffs.append(f"Contract[{v['id']}].{k}: expected {exp_v!r}, got {got.get(k)!r}")

    for v in suite["dose_parser_vectors"]:
        _approx_equal(py_out["dose"][v["id"]], v["expected"], f"Contract[{v['id']}]", diffs)

    for v in suite["frequency_parser_vectors"]:
        _approx_equal(py_out["frequency"][v["id"]], v["expected"], f"Contract[{v['id']}]", diffs)

    for v in suite["date_parser_vectors"]:
        got = py_out["date"][v["id"]]
        exp = v["expected"]
        if got["valid"] != exp["valid"]:
            diffs.append(f"Contract[{v['id']}].valid: expected {exp['valid']!r}, got {got['valid']!r}")
        elif exp["valid"]:
            for k in ("iso_display", "sort_date", "is_partial"):
                if got[k] != exp[k]:
                    diffs.append(f"Contract[{v['id']}].{k}: expected {exp[k]!r}, got {got[k]!r}")

    for v in suite["negex_vectors"]:
        cleaned = py_out["negex"][v["id"]].lower()
        for term in v["expected"]["must_contain"]:
            if term.lower() not in cleaned:
                diffs.append(f"Contract[{v['id']}]: missing expected term {term!r} in {cleaned!r}")
        for term in v["expected"]["must_not_contain"]:
            if term.lower() in cleaned:
                diffs.append(f"Contract[{v['id']}]: leaked negated term {term!r} in {cleaned!r}")

    for v in suite["reconciliation_vectors"]:
        got = py_out["reconciliation"][v["id"]]
        exp = v["expected"]
        if "anomaly_types" in exp:
            got_types = [a["type"] for a in got["anomalies"]]
            if got_types != exp["anomaly_types"]:
                diffs.append(f"Contract[{v['id']}].anomaly_types: expected {exp['anomaly_types']!r}, got {got_types!r}")
        if "excluded_count" in exp and len(got["excluded_order_ids"]) != exp["excluded_count"]:
            diffs.append(f"Contract[{v['id']}].excluded_count: expected {exp['excluded_count']}, got {len(got['excluded_order_ids'])}")
        if "edc_count" in exp and len(got["edc_proposals"]) != exp["edc_count"]:
            diffs.append(f"Contract[{v['id']}].edc_count: expected {exp['edc_count']}, got {len(got['edc_proposals'])}")
        if "edc_segments" in exp:
            for idx, seg_exp in enumerate(exp["edc_segments"]):
                seg_got = got["edc_proposals"][idx]
                for k, ev in seg_exp.items():
                    if seg_got.get(k) != ev:
                        diffs.append(f"Contract[{v['id']}].edc[{idx}].{k}: expected {ev!r}, got {seg_got.get(k)!r}")
        if exp.get("emar_contradicted") and not got["anomalies"][0]["emar_contradicted"]:
            diffs.append(f"Contract[{v['id']}]: expected emar_contradicted=True")


def main() -> int:
    with open(GOLDEN_PATH, encoding="utf-8") as f:
        suite = json.load(f)
    with open(LONGITUDINAL_PATH, encoding="utf-8") as f:
        longitudinal_cases = json.load(f)

    py_out = _eval_python(suite, longitudinal_cases)
    ts_out = _eval_typescript()

    diffs: list[str] = []
    _verify_expected_contracts(suite, py_out, diffs)
    _approx_equal(py_out, ts_out, "parity", diffs)

    if diffs:
        print(f"CROSS-LANGUAGE PARITY FAILED ({len(diffs)} mismatches):")
        for d in diffs[:40]:
            print(f"  - {d}")
        return 1

    golden_total = sum(len(py_out[k]) for k in ("terminology", "dose", "frequency", "date", "negex", "reconciliation"))
    long_total = len(py_out["longitudinal_cases"])
    print(
        f"CROSS-LANGUAGE PARITY 100% PASSED: "
        f"{golden_total}/{golden_total} golden contract vectors + "
        f"{long_total}/{long_total} full multi-table longitudinal EHR patient runs "
        f"(Python conmed_engine <-> TypeScript web/src/domain exact match)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
