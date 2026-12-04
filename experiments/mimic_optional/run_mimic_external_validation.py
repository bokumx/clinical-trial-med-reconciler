"""
PhysioNet DUA-Compliant Offline External Validation Pipeline (Non-Circular Reference-Standard Design):
  - MIMIC-IV v3.1 (hosp/patients, admissions, transfers, prescriptions, pharmacy, emar, diagnoses_icd)
  - OHDSI Athena OMOP CDM v5 Vocabulary (NDC -> RxNorm multi-ingredient -> WHO ATC 5th-level standardization)
  - MIMIC-IV-ED v2.2 (ed/edstays, ed/pyxis, ed/medrecon home-to-inpatient admission MedRec linkage)
  - MIMIC-IV-Note v2.2 (note/discharge.csv.gz section availability & negation prevalence metadata)

METHODOLOGICAL RIGOR (Zero Circularity / Fixed Denominator):
  - Bedside eMAR is treated strictly as an INDEPENDENT REFERENCE STANDARD (never fed into CPOE Stages A-C).
  - Stages A, B, and C are evaluated on the EXACT SAME fixed eMAR-covered patient cohort with a fixed
    denominator (per 100 inpatient patient-days) for:
      (1) Drug-Day Exposure Misclassification (Sensitivity, PPV, F1, Over-Exposure Rate, Cohen's kappa)
      (2) Exact Timestamp-Level vs. Calendar-Day Bedside Concurrent Overlap PPV / False-Overlap Rate
      (3) Post-Discharge Ghost EDC Overhang % & CRN Workload (Proposed EDC Rows per 100 Patient-Days)
  - eMAR-Defined Exposure is reported strictly as a separate operational reference row (never self-evaluated).
  - All uncertainty intervals use 1,000x Patient-Cluster Bootstrap 95% CIs.

STRICT DATA GOVERNANCE (PhysioNet DUA):
  - Streams directly from local .zip archives using zipfile + gzip (zero extraction to repo).
  - NEVER prints, logs, or exports any subject_id, hadm_id, stay_id, raw patient rows, or clinical note text.
  - Emits ONLY anonymous aggregate statistics and 95% patient-level Bootstrap confidence intervals.
"""

import argparse
import csv
import gzip
import io
import json
import os
import random
import re
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Set, Tuple

import numpy as np

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(_REPO_ROOT, "ml_pipeline"))
from drug_dictionary import DRUG_CATALOG, parse_frequency, standardize_drug
from reconciliation_engine import reconcile_orders

SEED = 42
NEGATION_RE = re.compile(
    r"\b(?:denies|denied|no history of|negative for|without evidence of|ruled out|no known)\b",
    re.IGNORECASE,
)


def _open_gz_csv_from_zip(zf: zipfile.ZipFile, member: str):
    raw = zf.open(member, "r")
    gz = gzip.GzipFile(fileobj=raw, mode="rb")
    txt = io.TextIOWrapper(gz, encoding="utf-8", errors="replace", newline="")
    return csv.DictReader(txt), txt, gz, raw


def _open_gz_lines(zf_obj: zipfile.ZipFile, member: str):
    raw_s = zf_obj.open(member, "r")
    gz_s = gzip.GzipFile(fileobj=raw_s, mode="rb")
    txt_s = io.TextIOWrapper(gz_s, encoding="utf-8", errors="replace", newline="")
    hdr_line = next(txt_s)
    hdr_cols = next(csv.reader([hdr_line]))
    return txt_s, hdr_cols, gz_s, raw_s


def _parse_ts(val: str) -> Optional[datetime]:
    if not val:
        return None
    s = val.strip()
    if len(s) < 10:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:19] if len(fmt) > 10 else s[:10], fmt)
        except ValueError:
            continue
    return None


def _anchor_to_split(yg: str) -> str:
    s = (yg or "").strip()
    if any(y in s for y in ("2020", "2021", "2022")):
        return "test"
    if any(y in s for y in ("2017", "2018", "2019")):
        return "val"
    return "train"


def _normalize_ndc(ndc_raw: str) -> str:
    s = re.sub(r"[^0-9]", "", str(ndc_raw or "").strip())
    if not s or set(s) == {"0"}:
        return ""
    return s.zfill(11) if len(s) <= 11 else s


def _bootstrap_ci_ratio(
    per_subj_num: List[float],
    per_subj_den: List[float],
    scale: float = 100.0,
    n_boot: int = 1000,
    seed: int = SEED,
) -> List[float]:
    if not per_subj_num:
        return [0.0, 0.0]
    rng = np.random.RandomState(seed)
    num_arr = np.array(per_subj_num, dtype=float)
    den_arr = np.array(per_subj_den, dtype=float)
    n = len(num_arr)
    vals = []
    for _ in range(n_boot):
        idx = rng.randint(0, n, size=n)
        d = float(np.sum(den_arr[idx]))
        vals.append(float(np.sum(num_arr[idx]) / d) if d > 0 else 0.0)
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return [round(float(lo * scale), 2), round(float(hi * scale), 2)]


def _bootstrap_ci_f1(
    per_subj_tp: List[float],
    per_subj_fp: List[float],
    per_subj_fn: List[float],
    n_boot: int = 1000,
    seed: int = SEED,
) -> List[float]:
    if not per_subj_tp:
        return [0.0, 0.0]
    rng = np.random.RandomState(seed)
    tp = np.array(per_subj_tp, dtype=float)
    fp = np.array(per_subj_fp, dtype=float)
    fn = np.array(per_subj_fn, dtype=float)
    n = len(tp)
    vals = []
    for _ in range(n_boot):
        idx = rng.randint(0, n, size=n)
        t = float(np.sum(tp[idx]))
        den = 2.0 * t + float(np.sum(fp[idx])) + float(np.sum(fn[idx]))
        vals.append((2.0 * t / den) if den > 0 else 0.0)
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return [round(float(lo * 100.0), 2), round(float(hi * 100.0), 2)]


def _bootstrap_ci_kappa(
    per_subj_tp: List[float],
    per_subj_fp: List[float],
    per_subj_fn: List[float],
    per_subj_tn: List[float],
    n_boot: int = 1000,
    seed: int = SEED,
) -> List[float]:
    if not per_subj_tp:
        return [0.0, 0.0]
    rng = np.random.RandomState(seed)
    tp = np.array(per_subj_tp, dtype=float)
    fp = np.array(per_subj_fp, dtype=float)
    fn = np.array(per_subj_fn, dtype=float)
    tn = np.array(per_subj_tn, dtype=float)
    n = len(tp)
    vals = []
    for _ in range(n_boot):
        idx = rng.randint(0, n, size=n)
        a = float(np.sum(tp[idx]))
        b = float(np.sum(fp[idx]))
        c = float(np.sum(fn[idx]))
        d = float(np.sum(tn[idx]))
        tot = a + b + c + d
        if tot <= 0:
            vals.append(0.0)
            continue
        po = (a + d) / tot
        pe = ((a + b) * (a + c) + (c + d) * (b + d)) / (tot * tot)
        vals.append((po - pe) / (1.0 - pe) if pe < 1.0 else 0.0)
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return [round(float(lo), 4), round(float(hi), 4)]


def _pick_route_aware_atc(atc_candidates: List[Tuple[int, str, str]], route: str = "") -> Optional[Tuple[int, str, str]]:
    """Select route-appropriate WHO ATC using exact route tokens (never bare substring 'IN' or 'OU'!)."""
    if not atc_candidates:
        return None
    tokens = set(re.findall(r"[A-Z]+", (route or "").strip().upper()))
    preferred_prefixes: Tuple[str, ...] = ()
    if tokens & {"OPHTH", "OPHTHALMIC", "EYE", "OU", "OD", "OS", "OTIC", "EAR", "AU", "AD", "AS"}:
        preferred_prefixes = ("S01", "S02", "S03")
    elif tokens & {"TOP", "TOPICAL", "DERM", "SKIN", "TP"}:
        preferred_prefixes = ("D07", "D01", "D06", "D")
    elif tokens & {"INH", "IH", "INHALATION", "NEB", "NEBULIZER"}:
        preferred_prefixes = ("R03",)
    elif tokens & {"NASAL", "IN", "INTRANASAL"}:
        preferred_prefixes = ("R01",)
    elif tokens & {"IV", "IVPB", "INTRAVENOUS", "IM", "INTRAMUSCULAR", "SC", "SQ", "SUBCUTANEOUS", "PO", "ORAL", "NG", "MOUTH"}:
        preferred_prefixes = ("B01", "H02", "J01", "C", "A", "N")

    if preferred_prefixes:
        for pref in preferred_prefixes:
            matches = [c for c in atc_candidates if c[1].startswith(pref)]
            if matches:
                return sorted(matches, key=lambda x: (x[0], x[1]))[0]
    return sorted(atc_candidates, key=lambda x: (x[0], x[1]))[0]


def build_athena_ndc_to_atc_map(
    athena_zip_path: str, target_ndcs: Set[str]
) -> Tuple[Dict[str, Tuple[str, List[Tuple[int, str, str]]]], Dict[str, str]]:
    """
    Stream OHDSI Athena OMOP v5 zip in bounded memory (<100 MB) to map ONLY target NDC codes
    observed in MIMIC-IV / MIMIC-IV-ED -> standard RxNorm multi-ingredient set -> WHO ATC candidates.
    Handles 9-digit product NDCs natively without corrupting them via left zero-padding to 11 digits.
    """
    t0 = time.time()
    target_9 = {n[:9] for n in target_ndcs if len(n) >= 9}
    cid_to_ndc11_codes: Dict[int, List[str]] = defaultdict(list)
    cid_to_ndc9_codes: Dict[int, List[str]] = defaultdict(list)
    atc_cid_to_info: Dict[int, Tuple[str, str, str]] = {}
    rx_ing_cid_to_name: Dict[int, str] = {}
    vocab_versions: Dict[str, str] = {}

    with zipfile.ZipFile(athena_zip_path, "r") as zf:
        with zf.open("VOCABULARY.csv", "r") as vf:
            vreader = csv.DictReader(io.TextIOWrapper(vf, encoding="utf-8", errors="replace"), delimiter="\t")
            for r in vreader:
                vid = r.get("vocabulary_id", "")
                if vid in ("NDC", "RxNorm", "ATC", "ICD10CM", "ICD9CM"):
                    vocab_versions[vid] = r.get("vocabulary_version", "")

        # Pass 1: CONCEPT.csv
        with zf.open("CONCEPT.csv", "r") as cf:
            txt_c = io.TextIOWrapper(cf, encoding="utf-8", errors="replace")
            hdr = next(txt_c).rstrip("\r\n").split("\t")
            i_cid = hdr.index("concept_id")
            i_name = hdr.index("concept_name")
            i_vid = hdr.index("vocabulary_id")
            i_cls = hdr.index("concept_class_id")
            i_code = hdr.index("concept_code")
            for line in txt_c:
                if "\tNDC\t" not in line and "\tATC\t" not in line and "\tRxNorm\t" not in line:
                    continue
                parts = line.rstrip("\r\n").split("\t")
                vid = parts[i_vid]
                if vid == "NDC":
                    code_raw = re.sub(r"[^0-9]", "", parts[i_code])
                    if not code_raw:
                        continue
                    if len(code_raw) == 9:
                        if code_raw in target_9:
                            cid_to_ndc9_codes[int(parts[i_cid])].append(code_raw)
                    else:
                        code11 = code_raw.zfill(11) if len(code_raw) <= 11 else code_raw
                        if code11 in target_ndcs or code_raw in target_ndcs or (len(code11) >= 9 and code11[:9] in target_9):
                            cid_to_ndc11_codes[int(parts[i_cid])].append(code11)
                elif vid == "ATC":
                    cls_id = parts[i_cls]
                    if cls_id in ("ATC 5th", "ATC 4th", "ATC 3rd"):
                        atc_cid_to_info[int(parts[i_cid])] = (
                            parts[i_code],
                            parts[i_name].upper(),
                            cls_id,
                        )
                elif vid == "RxNorm" and parts[i_cls] == "Ingredient":
                    rx_ing_cid_to_name[int(parts[i_cid])] = parts[i_name].upper()

        needed_ndc_cids_str = {str(c) for c in (set(cid_to_ndc11_codes.keys()) | set(cid_to_ndc9_codes.keys()))}
        ndc_cid_to_std_rx: Dict[int, int] = {}

        # Pass 2: CONCEPT_RELATIONSHIP.csv
        with zf.open("CONCEPT_RELATIONSHIP.csv", "r") as rf:
            txt_r = io.TextIOWrapper(rf, encoding="utf-8", errors="replace")
            hdr = next(txt_r).rstrip("\r\n").split("\t")
            i_c1 = hdr.index("concept_id_1")
            i_c2 = hdr.index("concept_id_2")
            i_rel = hdr.index("relationship_id")
            i_inv = hdr.index("invalid_reason")
            for line in txt_r:
                if "\tMaps to\t" not in line:
                    continue
                t1 = line.find("\t")
                if i_c1 == 0 and line[:t1] not in needed_ndc_cids_str:
                    continue
                parts = line.rstrip("\r\n").split("\t")
                if parts[i_rel] != "Maps to" or (len(parts) > i_inv and parts[i_inv]):
                    continue
                if parts[i_c1] in needed_ndc_cids_str:
                    ndc_cid_to_std_rx[int(parts[i_c1])] = int(parts[i_c2])

        needed_std_rx_str = {str(c) for c in ndc_cid_to_std_rx.values()}
        std_rx_to_atcs: Dict[int, List[Tuple[int, str, str]]] = defaultdict(list)
        std_rx_to_ings: Dict[int, Set[str]] = defaultdict(set)

        # Pass 3: CONCEPT_ANCESTOR.csv
        with zf.open("CONCEPT_ANCESTOR.csv", "r") as af:
            txt_a = io.TextIOWrapper(af, encoding="utf-8", errors="replace")
            hdr = next(txt_a).rstrip("\r\n").split("\t")
            i_anc = hdr.index("ancestor_concept_id")
            i_desc = hdr.index("descendant_concept_id")
            for line in txt_a:
                parts = line.rstrip("\r\n").split("\t", 3)
                desc_s = parts[i_desc]
                if desc_s not in needed_std_rx_str:
                    continue
                anc = int(parts[i_anc])
                desc = int(desc_s)
                if anc in atc_cid_to_info:
                    code, name, cls_id = atc_cid_to_info[anc]
                    prio = 0 if cls_id == "ATC 5th" else (1 if cls_id == "ATC 4th" else 2)
                    std_rx_to_atcs[desc].append((prio, code, name))
                if anc in rx_ing_cid_to_name:
                    std_rx_to_ings[desc].add(rx_ing_cid_to_name[anc])

    # Assemble final map STRICTLY keyed by target_ndcs (zero 9-digit neighbor inflation!)
    ndc_to_info: Dict[str, Tuple[str, List[Tuple[int, str, str]]]] = {}
    ndc9_to_info: Dict[str, Tuple[str, List[Tuple[int, str, str]]]] = {}
    for ndc_cid, std_rx in ndc_cid_to_std_rx.items():
        atc_list = std_rx_to_atcs.get(std_rx) or []
        ings = sorted(std_rx_to_ings.get(std_rx) or [])
        ing_name = " / ".join(ings) if ings else (sorted(atc_list, key=lambda x: (x[0], x[1]))[0][2] if atc_list else "")
        if ing_name:
            payload = (ing_name, atc_list)
            for code11 in cid_to_ndc11_codes.get(ndc_cid, []):
                if code11 in target_ndcs:
                    ndc_to_info[code11] = payload
                if len(code11) >= 9 and code11[:9] not in ndc9_to_info:
                    ndc9_to_info[code11[:9]] = payload
            for code9 in cid_to_ndc9_codes.get(ndc_cid, []):
                if code9 not in ndc9_to_info:
                    ndc9_to_info[code9] = payload

    for n in target_ndcs:
        if n not in ndc_to_info and len(n) >= 9 and n[:9] in ndc9_to_info:
            ndc_to_info[n] = ndc9_to_info[n[:9]]

    print(
        f"[Athena] Mapped {len(ndc_to_info)} / {len(target_ndcs)} unique target NDCs "
        f"in {time.time() - t0:.1f}s (versions: {vocab_versions})",
        flush=True,
    )
    return ndc_to_info, vocab_versions


def run_validation(
    mimic_zip: str,
    athena_zip: str,
    ed_zip: Optional[str],
    note_zip: Optional[str],
    per_window_n: int = 320,
    max_scan_rx: int = 1_000_000,
    update_eval_json: bool = True,
) -> Dict:
    t_start = time.time()
    rng = random.Random(SEED)

    with zipfile.ZipFile(mimic_zip, "r") as zf:
        # 1. Patients: full temporal split counts across all 364,627 subjects
        subj_split: Dict[int, str] = {}
        split_total_subjects = Counter()
        reader, txt, gz, raw = _open_gz_csv_from_zip(zf, "mimic-iv-3.1/hosp/patients.csv.gz")
        for r in reader:
            sid = int(r["subject_id"])
            sp = _anchor_to_split(r.get("anchor_year_group", ""))
            subj_split[sid] = sp
            split_total_subjects[sp] += 1
        txt.close(); gz.close(); raw.close()

        # 2. Transfers: find subjects with multi-unit transfers (ER/WARD/ICU) across each temporal window
        subj_units: Dict[int, Set[str]] = defaultdict(set)
        reader, txt, gz, raw = _open_gz_csv_from_zip(zf, "mimic-iv-3.1/hosp/transfers.csv.gz")
        for r in reader:
            if (r.get("eventtype") or "").lower() == "discharge":
                continue
            sid = int(r["subject_id"])
            cu = (r.get("careunit") or "").strip()
            if cu:
                subj_units[sid].add(cu)
        txt.close(); gz.close(); raw.close()

        eligible_by_split: Dict[str, List[int]] = {"train": [], "val": [], "test": []}
        for sid, units in subj_units.items():
            if len(units) >= 2 and sid in subj_split:
                eligible_by_split[subj_split[sid]].append(sid)

        selected_subjects: Set[int] = set()
        selected_by_split: Dict[str, Set[int]] = {}
        for sp in ("train", "val", "test"):
            pool = sorted(eligible_by_split[sp])
            rng.shuffle(pool)
            chosen = set(pool[:per_window_n])
            selected_by_split[sp] = chosen
            selected_subjects |= chosen

        assert len(selected_by_split["train"] & selected_by_split["val"]) == 0
        assert len(selected_by_split["train"] & selected_by_split["test"]) == 0
        assert len(selected_by_split["val"] & selected_by_split["test"]) == 0
        selected_subj_str = {str(s) for s in selected_subjects}
        del subj_units

        # 3. Admissions (per-admission admittime + dischtime for exact admission-level patient-days & Kappa grid!)
        hadm_admit: Dict[int, datetime] = {}
        hadm_disch: Dict[int, datetime] = {}
        hadm_patient_days: Dict[int, int] = {}
        hadm_admit_days_set: Dict[int, Set[str]] = defaultdict(set)
        cohort_hadms: Set[int] = set()
        hadm_to_subj: Dict[int, int] = {}
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/admissions.csv.gz")
        i_sid, i_hid = hdr.index("subject_id"), hdr.index("hadm_id")
        i_adm, i_disch = hdr.index("admittime"), hdr.index("dischtime")
        for line in txt:
            if line[: line.find(",")] not in selected_subj_str:
                continue
            row = next(csv.reader([line]))
            sid = int(row[i_sid])
            hid = int(row[i_hid])
            cohort_hadms.add(hid)
            hadm_to_subj[hid] = sid
            at = _parse_ts(row[i_adm])
            dt = _parse_ts(row[i_disch])
            if at:
                hadm_admit[hid] = at
            if dt:
                hadm_disch[hid] = dt
            if at and dt and dt >= at:
                # Cap individual admission grid expansion at 180 days (consistent across patient-days & TN grid)
                cur_d = at.date()
                end_d = min(dt.date(), at.date() + timedelta(days=179))
                while cur_d <= end_d:
                    hadm_admit_days_set[hid].add(cur_d.strftime("%Y-%m-%d"))
                    cur_d += timedelta(days=1)
                hadm_patient_days[hid] = len(hadm_admit_days_set[hid])
        txt.close(); gz.close(); raw.close()

        # Transfers strictly for selected cohort
        cohort_transfers_sorted: Dict[int, List[Tuple[datetime, Optional[datetime], str]]] = defaultdict(list)
        cohort_transfers_raw: Dict[int, List[Tuple[Optional[datetime], Optional[datetime], str]]] = defaultdict(list)
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/transfers.csv.gz")
        i_hid = hdr.index("hadm_id")
        i_ev, i_cu = hdr.index("eventtype"), hdr.index("careunit")
        i_in, i_out = hdr.index("intime"), hdr.index("outtime")
        for line in txt:
            if line[: line.find(",")] not in selected_subj_str:
                continue
            row = next(csv.reader([line]))
            hid_str = row[i_hid]
            if not hid_str:
                continue
            hid = int(hid_str)
            in_t = _parse_ts(row[i_in])
            out_t = _parse_ts(row[i_out])
            cu = (row[i_cu] or "").strip()
            cohort_transfers_raw[hid].append((in_t, out_t, cu))
            if (row[i_ev] or "").lower() != "discharge" and in_t is not None:
                cohort_transfers_sorted[hid].append((in_t, out_t, cu))
        txt.close(); gz.close(); raw.close()
        for hid in cohort_transfers_sorted:
            cohort_transfers_sorted[hid].sort(key=lambda x: x[0])

        # 4. Prescriptions: 1M audit (79-drug string dict + NDC collection) AND cohort extraction
        pop_rows = 0
        pop_main_rows = 0
        pop_fixed_dict_mapped_main = 0
        pop_ndc_route_counts: Counter = Counter()  # (ndc11, route) -> count
        pop_fp_checks = Counter()
        cohort_rx_by_subj: Dict[int, List[Dict]] = defaultdict(list)
        target_ndcs: Set[str] = set()

        t_rx = time.time()
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/prescriptions.csv.gz")
        i_hid = hdr.index("hadm_id")
        i_pid = hdr.index("pharmacy_id")
        i_dt = hdr.index("drug_type")
        i_drug = hdr.index("drug")
        i_ndc = hdr.index("ndc")
        i_st = hdr.index("starttime")
        i_et = hdr.index("stoptime")
        i_dv = hdr.index("dose_val_rx")
        i_du = hdr.index("dose_unit_rx")
        i_d24 = hdr.index("doses_per_24_hrs")
        i_rt = hdr.index("route")
        for line in txt:
            c0 = line.find(",")
            sid_s = line[:c0]
            in_cohort = sid_s in selected_subj_str
            need_pop = pop_rows < max_scan_rx
            if not in_cohort and not need_pop:
                continue
            row = next(csv.reader([line]))
            dtype = (row[i_dt] or "MAIN").strip().upper()
            drug_str = (row[i_drug] or "").strip()
            ndc11 = _normalize_ndc(row[i_ndc])
            route_raw = (row[i_rt] or "").strip()

            if need_pop:
                pop_rows += 1
                if dtype == "MAIN":
                    pop_main_rows += 1
                    std = standardize_drug(drug_str, route=route_raw)
                    if std["is_mapped"]:
                        pop_fixed_dict_mapped_main += 1
                    low_d = drug_str.lower()
                    if "levetiracetam" in low_d and std["cmdecod"] == "ACETAMINOPHEN":
                        pop_fp_checks["levetiracetam_to_apap"] += 1
                    if "acetate" in low_d and std["cmdecod"] == "ACETAMINOPHEN":
                        pop_fp_checks["acetate_to_apap"] += 1
                    if "atovaquone" in low_d and std["cmdecod"] == "ATORVASTATIN":
                        pop_fp_checks["atovaquone_to_atorvastatin"] += 1
                    if "ketoconazole" in low_d and std["cmdecod"] == "KETOROLAC":
                        pop_fp_checks["ketoconazole_to_ketorolac"] += 1
                    if "methylprednisolone" in low_d and std["cmdecod"] == "PREDNISOLONE":
                        pop_fp_checks["methylpred_to_prednisolone"] += 1
                    if ndc11:
                        pop_ndc_route_counts[(ndc11, route_raw)] += 1
                        target_ndcs.add(ndc11)

            if in_cohort:
                sid = int(sid_s)
                pid_str = row[i_pid]
                pid = int(pid_str) if pid_str else None
                if ndc11:
                    target_ndcs.add(ndc11)
                cohort_rx_by_subj[sid].append(
                    {
                        "hadm_id": int(row[i_hid]) if row[i_hid] else None,
                        "pharmacy_id": pid,
                        "drug_type": dtype,
                        "drug": drug_str,
                        "ndc11": ndc11,
                        "starttime": row[i_st],
                        "stoptime": row[i_et],
                        "dose_val_rx": row[i_dv],
                        "dose_unit_rx": row[i_du],
                        "doses_per_24_hrs": row[i_d24],
                        "route": route_raw,
                    }
                )
        txt.close(); gz.close(); raw.close()
        print(f"[MIMIC-IV] Prescriptions scanned in {time.time() - t_rx:.1f}s (cohort subjects w/ rx: {len(cohort_rx_by_subj)})", flush=True)

        # 5. Pharmacy frequencies for cohort
        t_ph = time.time()
        cohort_pharm_freq: Dict[int, str] = {}
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/pharmacy.csv.gz")
        i_pid = hdr.index("pharmacy_id")
        i_frq = hdr.index("frequency")
        for line in txt:
            if line[: line.find(",")] not in selected_subj_str:
                continue
            row = next(csv.reader([line]))
            pid_str = row[i_pid]
            if pid_str:
                cohort_pharm_freq[int(pid_str)] = (row[i_frq] or "").strip().upper()
        txt.close(); gz.close(); raw.close()
        print(f"[MIMIC-IV] Pharmacy scanned in {time.time() - t_ph:.1f}s ({len(cohort_pharm_freq)} cohort orders)", flush=True)

        # 6. Independent Bedside eMAR Reference Standard (admission-level eligibility + strict administered-only filter!)
        t_em = time.time()
        emar_admin_spans: Dict[int, Tuple[datetime, datetime, int]] = {}
        emar_admin_dates: Dict[int, Set[str]] = defaultdict(set)
        subjects_with_emar: Set[int] = set()
        hadms_with_emar: Set[int] = set()
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/emar.csv.gz")
        i_hid = hdr.index("hadm_id")
        i_pid = hdr.index("pharmacy_id")
        i_ev = hdr.index("event_txt")
        i_ct = hdr.index("charttime")
        _EMAR_POS = ("administered", "started", "applied", "restarted", "confirmed", "flushed")
        _EMAR_NEG = (
            "not given", "not applied", "not flushed", "not started",
            "not administered", "not confirmed", "stopped", "hold", "held",
            "refused", "delayed", "removed", "paused",
        )
        for line in txt:
            c0 = line.find(",")
            sid_s = line[:c0]
            if sid_s not in selected_subj_str:
                continue
            row = next(csv.reader([line]))
            sid = int(sid_s)
            subjects_with_emar.add(sid)
            hid_str = row[i_hid]
            pid_str = row[i_pid]
            if not pid_str:
                continue
            ev = (row[i_ev] or "").strip().lower()
            is_admin = any(k in ev for k in _EMAR_POS) and not any(k in ev for k in _EMAR_NEG)
            if not is_admin:
                continue
            ct = _parse_ts(row[i_ct])
            if ct is None:
                continue
            if hid_str:
                hadms_with_emar.add(int(hid_str))
            pid = int(pid_str)
            emar_admin_dates[pid].add(ct.strftime("%Y-%m-%d"))
            cur = emar_admin_spans.get(pid)
            if cur is None:
                emar_admin_spans[pid] = (ct, ct, 1)
            else:
                emar_admin_spans[pid] = (min(cur[0], ct), max(cur[1], ct), cur[2] + 1)
        txt.close(); gz.close(); raw.close()
        print(
            f"[MIMIC-IV] eMAR scanned in {time.time() - t_em:.1f}s "
            f"({len(subjects_with_emar)} cohort subjects, {len(hadms_with_emar)} eMAR-verified admissions)",
            flush=True,
        )

        # 7. Diagnoses ICD-9 vs ICD-10 shift
        dx_ver_by_split: Dict[str, Counter] = {"train": Counter(), "val": Counter(), "test": Counter()}
        txt, hdr, gz, raw = _open_gz_lines(zf, "mimic-iv-3.1/hosp/diagnoses_icd.csv.gz")
        i_ver = hdr.index("icd_version")
        for line in txt:
            c0 = line.find(",")
            sid_s = line[:c0]
            if sid_s not in selected_subj_str:
                continue
            row = next(csv.reader([line]))
            dx_ver_by_split[subj_split[int(sid_s)]][str(row[i_ver])] += 1
        txt.close(); gz.close(); raw.close()

    # 8. MIMIC-IV-ED v2.2 extraction BEFORE Athena so ED medrecon NDCs also map through Athena!
    ed_stats: Dict = {"available": False}
    ed_medrecon_ndcs_by_hadm: Dict[int, Set[str]] = defaultdict(set)
    ed_stay_to_hadm: Dict[int, int] = {}
    pyxis_rows = 0
    pyxis_hadms: Set[int] = set()
    medrecon_rows = 0
    medrecon_hadms: Set[int] = set()
    if ed_zip and os.path.exists(ed_zip):
        with zipfile.ZipFile(ed_zip, "r") as ezf:
            reader, txt, gz, raw = _open_gz_csv_from_zip(ezf, "mimic-iv-ed-2.2/ed/edstays.csv.gz")
            for r in reader:
                hid_str = r.get("hadm_id", "")
                if hid_str and int(hid_str) in cohort_hadms:
                    ed_stay_to_hadm[int(r["stay_id"])] = int(hid_str)
            txt.close(); gz.close(); raw.close()

            reader, txt, gz, raw = _open_gz_csv_from_zip(ezf, "mimic-iv-ed-2.2/ed/pyxis.csv.gz")
            for r in reader:
                stid = int(r["stay_id"])
                if stid in ed_stay_to_hadm:
                    pyxis_rows += 1
                    pyxis_hadms.add(ed_stay_to_hadm[stid])
            txt.close(); gz.close(); raw.close()

            reader, txt, gz, raw = _open_gz_csv_from_zip(ezf, "mimic-iv-ed-2.2/ed/medrecon.csv.gz")
            for r in reader:
                stid = int(r["stay_id"])
                if stid in ed_stay_to_hadm:
                    hid = ed_stay_to_hadm[stid]
                    medrecon_rows += 1
                    medrecon_hadms.add(hid)
                    m_ndc = _normalize_ndc(r.get("ndc", ""))
                    if m_ndc:
                        ed_medrecon_ndcs_by_hadm[hid].add(m_ndc)
                        target_ndcs.add(m_ndc)
            txt.close(); gz.close(); raw.close()

    # 9. OHDSI Athena Vocabulary Mapping (NDC -> RxNorm Multi-Ingredient -> Route-Aware WHO ATC)
    ndc_to_info, vocab_versions = build_athena_ndc_to_atc_map(athena_zip, target_ndcs)

    athena_mapped_main_rows = 0
    athena_atc_main_rows = 0
    athena_combo_main_rows = 0
    main_with_valid_ndc = 0
    for (ndc11, route_raw), cnt in pop_ndc_route_counts.items():
        main_with_valid_ndc += cnt
        info = ndc_to_info.get(ndc11)
        if info:
            ing_name, atc_list = info
            athena_mapped_main_rows += cnt
            if " / " in ing_name:
                athena_combo_main_rows += cnt
            if _pick_route_aware_atc(atc_list, route_raw) is not None:
                athena_atc_main_rows += cnt

    # Finish MIMIC-IV-ED Home-to-Inpatient Admission Medication Reconciliation Linkage (via Athena RxNorm!)
    if ed_zip and os.path.exists(ed_zip):
        inpatient_ings_by_hadm: Dict[int, Set[str]] = defaultdict(set)
        for sid, raw_list in cohort_rx_by_subj.items():
            for rx in raw_list:
                hid = rx["hadm_id"]
                if hid is None or rx["drug_type"] == "BASE":
                    continue
                info = ndc_to_info.get(rx["ndc11"])
                ing = info[0] if info else standardize_drug(rx["drug"])["cmdecod"]
                if ing:
                    inpatient_ings_by_hadm[hid].add(ing)

        total_home_ing_pairs = 0
        continued_inpatient_pairs = 0
        held_or_discrepant_pairs = 0
        hadms_with_both = 0
        for hid, home_ndcs in ed_medrecon_ndcs_by_hadm.items():
            if hid not in inpatient_ings_by_hadm:
                continue
            home_ings = {ndc_to_info[n][0] for n in home_ndcs if n in ndc_to_info}
            if not home_ings:
                continue
            hadms_with_both += 1
            inp_set = inpatient_ings_by_hadm[hid]
            for h_ing in home_ings:
                total_home_ing_pairs += 1
                if h_ing in inp_set:
                    continued_inpatient_pairs += 1
                else:
                    held_or_discrepant_pairs += 1

        ed_stats = {
            "available": True,
            "cohort_admissions_total": len(cohort_hadms),
            "admissions_with_ed_stay": len(set(ed_stay_to_hadm.values())),
            "admissions_with_ed_stay_pct": round(100.0 * len(set(ed_stay_to_hadm.values())) / max(len(cohort_hadms), 1), 1),
            "admissions_with_ed_pyxis_dispense": len(pyxis_hadms),
            "ed_pyxis_dispense_rows": pyxis_rows,
            "admissions_with_ed_medrecon": len(medrecon_hadms),
            "ed_medrecon_home_med_rows": medrecon_rows,
            "admission_medrec_evaluated_stays": hadms_with_both,
            "admission_medrec_home_ingredients": total_home_ing_pairs,
            "admission_medrec_continued_inpatient_pct": round(
                100.0 * continued_inpatient_pairs / max(total_home_ing_pairs, 1), 1
            ),
            "admission_medrec_held_or_discrepant_pct": round(
                100.0 * held_or_discrepant_pairs / max(total_home_ing_pairs, 1), 1
            ),
        }

    # 10. MIMIC-IV-Note v2.2 Discharge Summary coverage & negation prevalence (ZERO raw text stored or printed!)
    note_stats: Dict = {"available": False}
    if note_zip and os.path.exists(note_zip):
        t_nt = time.time()
        csv.field_size_limit(min(sys.maxsize, 2**31 - 1))
        cohort_hadms_str = {str(h) for h in cohort_hadms}
        with zipfile.ZipFile(note_zip, "r") as nzf:
            note_hadms_seen: Set[int] = set()
            notes_by_split = Counter()
            hadms_by_split = Counter(subj_split[hadm_to_subj[h]] for h in cohort_hadms)
            has_disch_meds_sec = 0
            has_hospital_course_sec = 0
            has_negation_cues = 0
            note_lengths: List[int] = []
            raw = nzf.open("note/discharge.csv.gz", "r")
            gz = gzip.GzipFile(fileobj=raw, mode="rb")
            txt = io.TextIOWrapper(gz, encoding="utf-8", errors="replace", newline="")
            creader = csv.reader(txt)
            hdr = next(creader)
            i_hid = hdr.index("hadm_id")
            i_txt = hdr.index("text")
            for row in creader:
                if len(row) <= i_txt:
                    continue
                hid_str = row[i_hid]
                if hid_str not in cohort_hadms_str:
                    continue
                hid = int(hid_str)
                if hid in note_hadms_seen:
                    continue
                note_hadms_seen.add(hid)
                body = row[i_txt] or ""
                notes_by_split[subj_split[hadm_to_subj[hid]]] += 1
                note_lengths.append(len(body))
                low_body = body.lower()
                if "discharge medications:" in low_body:
                    has_disch_meds_sec += 1
                if "brief hospital course:" in low_body:
                    has_hospital_course_sec += 1
                if NEGATION_RE.search(body):
                    has_negation_cues += 1
            txt.close(); gz.close(); raw.close()
            notes_matched = len(note_hadms_seen)
            print(f"[MIMIC-IV-Note] Scanned discharge.csv.gz in {time.time() - t_nt:.1f}s ({notes_matched} unique cohort admissions w/ notes)", flush=True)

            note_stats = {
                "available": True,
                "cohort_admissions_with_discharge_note": notes_matched,
                "discharge_note_coverage_pct": round(100.0 * notes_matched / max(len(cohort_hadms), 1), 1),
                "coverage_by_split_pct": {
                    sp: round(100.0 * notes_by_split[sp] / max(hadms_by_split[sp], 1), 1)
                    for sp in ("train", "val", "test")
                },
                "has_discharge_medications_section_pct": round(100.0 * has_disch_meds_sec / max(notes_matched, 1), 1),
                "has_brief_hospital_course_section_pct": round(100.0 * has_hospital_course_sec / max(notes_matched, 1), 1),
                "notes_with_explicit_negation_cues_pct": round(100.0 * has_negation_cues / max(notes_matched, 1), 1),
                "median_note_chars": int(np.median(note_lengths)) if note_lengths else 0,
            }

    # 11. NON-CIRCULAR ADMISSION-LEVEL (hadm_id) CPOE vs. INDEPENDENT eMAR EXPOSURE MISCLASSIFICATION STUDY
    # Eliminates both pre-eMAR admission contamination (2008-2016) AND cross-admission O(K^2) Kappa TN inflation!
    def _canonical_ref_ing(rx: Dict) -> str:
        info = ndc_to_info.get(rx["ndc11"])
        if info:
            return info[0]
        return standardize_drug(rx["drug"], route=rx["route"])["cmdecod"]

    active_subjects = {s for s, lst in cohort_rx_by_subj.items() if lst}
    cohort_rx_by_hadm: Dict[int, List[Dict]] = defaultdict(list)
    for sid, rx_list in cohort_rx_by_subj.items():
        for rx in rx_list:
            if rx["hadm_id"] is not None:
                cohort_rx_by_hadm[rx["hadm_id"]].append(rx)

    fixed_emar_hadms = sorted(
        hid for hid in cohort_hadms
        if hid in hadms_with_emar and hadm_patient_days.get(hid, 0) > 0 and cohort_rx_by_hadm.get(hid)
    )
    fixed_emar_subjects = sorted({hadm_to_subj[h] for h in fixed_emar_hadms})
    fixed_total_patient_days = sum(hadm_patient_days[h] for h in fixed_emar_hadms)
    test_2020_2022_hadms = [h for h in fixed_emar_hadms if subj_split[hadm_to_subj[h]] == "test"]

    # Independent bedside eMAR drug-day ground truth per ADMISSION (hadm_id)
    hadm_emar_ref_drug_days: Dict[int, Set[Tuple[str, str]]] = {}
    hadm_drug_universe: Dict[int, Set[str]] = {}
    for hid in fixed_emar_hadms:
        ref_set: Set[Tuple[str, str]] = set()
        univ: Set[str] = set()
        for rx in cohort_rx_by_hadm[hid]:
            if rx["drug_type"] == "BASE":
                continue
            std_check = standardize_drug(rx["drug"], route=rx["route"])
            if std_check["is_non_conmed"]:
                continue
            ing = _canonical_ref_ing(rx)
            univ.add(ing)
            pid = rx["pharmacy_id"]
            if pid is not None and pid in emar_admin_dates:
                for d_str in emar_admin_dates[pid]:
                    ref_set.add((ing, d_str))
        hadm_emar_ref_drug_days[hid] = ref_set
        hadm_drug_universe[hid] = univ

    def _lookup_unit(hid: Optional[int], st: datetime, use_fixed_transfers: bool) -> Tuple[str, str]:
        if hid is None:
            return "WARD", "Inpatient Ward"
        if not use_fixed_transfers:
            for in_t, out_t, cu in cohort_transfers_raw.get(hid, []):
                if in_t and (out_t is None or in_t <= st <= out_t):
                    cl = cu.lower()
                    if "emergency" in cl:
                        return "ER", cu
                    if "icu" in cl or "ccu" in cl:
                        return "ICU", cu
                    return "WARD", cu or "UNKNOWN"
            return "WARD", "Inpatient Ward"
        for in_t, out_t, cu in cohort_transfers_sorted.get(hid, []):
            if in_t <= st and (out_t is None or st <= out_t):
                cl = cu.lower()
                if "emergency" in cl:
                    return "ER", cu
                if "icu" in cl or "ccu" in cl or "intensive" in cl:
                    return "ICU", cu
                return "WARD", cu or "Inpatient Ward"
        return "WARD", "Inpatient Ward"

    def _dosing_window_hours(freq_str: str) -> float:
        pf = parse_frequency(freq_str)
        dm = pf.get("daily_multiplier")
        if dm and dm > 0:
            return min(max(24.0 / dm, 2.0), 24.0)
        return 6.0

    def _run_fixed_cohort_stage(
        hadms_subset: List[int],
        stage_id: str,
        stage_name: str,
        use_athena: bool,
        use_pharmacy: bool,
        use_fixed_engine: bool,
        is_emar_reference_mode: bool = False,
    ) -> Dict:
        """
        Evaluate a stage strictly on eMAR-verified admissions (hadm_id), clustered by subject_id for 95% CIs.
        - CPOE Stages A/B/C: eMAR is NEVER used as input; eMAR is strictly an independent reference standard.
        - eMAR Reference Row: reports operational workload ONLY (zero self-evaluation / zero circularity).
        """
        by_subj: Dict[int, List[int]] = defaultdict(list)
        for h in hadms_subset:
            by_subj[hadm_to_subj[h]].append(h)
        subset_subjects = sorted(by_subj.keys())
        subset_patient_days = sum(hadm_patient_days[h] for h in hadms_subset)

        total_orders = 0
        total_anomalies = 0
        total_edc = 0
        type_counts = Counter()
        ghost_past_disch_rows = 0
        total_checked_disch_rows = 0

        ps_pdays: List[float] = []
        ps_anm: List[float] = []
        ps_edc: List[float] = []
        ps_ghost_num: List[float] = []
        ps_ghost_den: List[float] = []

        ps_dd_tp: List[float] = []
        ps_dd_fp: List[float] = []
        ps_dd_fn: List[float] = []
        ps_dd_tn: List[float] = []

        # Overall & Stratified Alert Audit (Duplicate alerts separated from Titration/PRN!)
        alert_total = 0
        alert_ts_true = 0
        alert_date_true = 0
        ps_ts_fp_num: List[float] = []
        ps_ts_tp_num: List[float] = []
        ps_date_fp_num: List[float] = []
        ps_alert_den: List[float] = []

        dup_alert_total = 0
        dup_ts_true = 0
        dup_win_true = 0
        ps_dup_ts_fp_num: List[float] = []
        ps_dup_win_fp_num: List[float] = []
        ps_dup_win_tp_num: List[float] = []
        ps_dup_den: List[float] = []
        non_dup_titration_prn_total = 0

        DUP_TYPES = {"ER_TO_WARD_DUPLICATE", "DUPLICATE_ORDER"}

        for sid in subset_subjects:
            s_pdays = 0
            s_anm = 0
            s_edc = 0
            s_ghost = 0
            s_checked = 0
            s_tp = s_fp = s_fn = s_tn = 0
            s_ts_tp = s_ts_fp = s_dt_fp = 0
            s_dup_den = s_dup_ts_fp = s_dup_win_fp = s_dup_win_tp = 0

            for hid in by_subj[sid]:
                raw_list = cohort_rx_by_hadm[hid]
                s_pdays += hadm_patient_days[hid]
                orders_for_engine = []
                order_meta = {}  # oid -> (hadm_id, pharmacy_id, canonical_ref_ing, dosing_window_hours)

                for idx, rx in enumerate(raw_list):
                    if (use_pharmacy or is_emar_reference_mode) and rx["drug_type"] == "BASE":
                        continue
                    st = _parse_ts(rx["starttime"])
                    et = _parse_ts(rx["stoptime"])
                    if st is None:
                        continue
                    if (use_pharmacy or is_emar_reference_mode) and et is not None and et < st:
                        continue

                    pid = rx["pharmacy_id"]
                    if is_emar_reference_mode:
                        if pid is None or pid not in emar_admin_spans:
                            continue
                        st_use, et_use, _ = emar_admin_spans[pid]
                    else:
                        st_use = st
                        et_use = et if (et and et >= st) else st

                    days_supply = max((et_use.date() - st_use.date()).days + 1, 1)
                    setting, dept = _lookup_unit(hid, st_use, use_fixed_transfers=use_fixed_engine)

                    freq = "QD"
                    if (use_pharmacy or is_emar_reference_mode) and pid in cohort_pharm_freq and cohort_pharm_freq[pid]:
                        freq = cohort_pharm_freq[pid]
                    elif rx["doses_per_24_hrs"]:
                        try:
                            d24 = float(rx["doses_per_24_hrs"])
                            if d24 <= 0:
                                freq = "PRN"
                            elif abs(d24 - 1) < 0.2:
                                freq = "QD"
                            elif abs(d24 - 2) < 0.2:
                                freq = "BID"
                            elif abs(d24 - 3) < 0.2:
                                freq = "TID"
                            elif abs(d24 - 4) < 0.2:
                                freq = "QID"
                            else:
                                freq = f"Q{max(int(round(24 / d24)), 1)}H"
                        except ValueError:
                            freq = "UNKNOWN" if use_pharmacy else "QD"
                    elif use_pharmacy or is_emar_reference_mode:
                        freq = "UNKNOWN"

                    athena_info = ndc_to_info.get(rx["ndc11"]) if (use_athena or is_emar_reference_mode) else None
                    atc_pick = _pick_route_aware_atc(athena_info[1], rx["route"]) if athena_info else None

                    oid = f"RX-{pid}-{idx}" if pid is not None else f"RX-N-{idx}"
                    dose_str = f"{rx['dose_val_rx']} {rx['dose_unit_rx']}".strip() or "1 unit"

                    orders_for_engine.append(
                        {
                            "order_id": oid,
                            "drug_name_raw": rx["drug"],
                            "cmdecod_override": athena_info[0] if athena_info else None,
                            "atc_code_override": atc_pick[1] if atc_pick else None,
                            "dose": dose_str,
                            "frequency": freq,
                            "route": rx["route"],
                            "start_date": st_use.strftime("%Y-%m-%d"),
                            "days_supply": days_supply,
                            "care_setting": setting,
                            "prescriber_dept": dept,
                        }
                    )
                    order_meta[oid] = (hid, pid, _canonical_ref_ing(rx), _dosing_window_hours(freq))

                res = reconcile_orders(
                    orders_for_engine,
                    carryover_mode="carryover",
                    use_atc_standardization=True,
                    use_clinical_rules=use_fixed_engine,
                    exclude_non_conmed=(use_pharmacy or is_emar_reference_mode),
                )

                n_ord = len(orders_for_engine)
                n_anm = len(res["anomalies"])
                n_edc = len(res["edc_proposals"])
                total_orders += n_ord
                total_anomalies += n_anm
                total_edc += n_edc
                s_anm += n_anm
                s_edc += n_edc

                for a in res["anomalies"]:
                    type_counts[a["type"]] += 1

                pred_drug_days: Set[Tuple[str, str]] = set()
                disch_dt = hadm_disch.get(hid)
                for row in res["edc_proposals"]:
                    if disch_dt is not None:
                        total_checked_disch_rows += 1
                        s_checked += 1
                        end_d = _parse_ts(row["cmendtc"])
                        if end_d and end_d.date() > (disch_dt.date() + timedelta(days=1)):
                            ghost_past_disch_rows += 1
                            s_ghost += 1

                    if not is_emar_reference_mode:
                        ref_ings = {order_meta[o][2] for o in row["source_order_ids"] if o in order_meta}
                        sd = _parse_ts(row["cmstdtc"])
                        ed = _parse_ts(row["cmendtc"])
                        if sd and ed and ed >= sd:
                            cur_d = sd.date()
                            cap_end = min(ed.date(), sd.date() + timedelta(days=179))
                            while cur_d <= cap_end:
                                d_s = cur_d.strftime("%Y-%m-%d")
                                for r_ing in ref_ings:
                                    pred_drug_days.add((r_ing, d_s))
                                cur_d += timedelta(days=1)

                if not is_emar_reference_mode:
                    # 1) Admission-Level (hadm_id) Independent eMAR Drug-Day Confusion Matrix (Zero O(K^2) TN Inflation!)
                    ref_set = hadm_emar_ref_drug_days[hid]
                    tp_h = len(pred_drug_days & ref_set)
                    fp_h = len(pred_drug_days - ref_set)
                    fn_h = len(ref_set - pred_drug_days)
                    grid_h = max(len(hadm_drug_universe[hid]) * len(hadm_admit_days_set[hid]), tp_h + fp_h + fn_h)
                    tn_h = max(grid_h - (tp_h + fp_h + fn_h), 0)
                    s_tp += tp_h
                    s_fp += fp_h
                    s_fn += fn_h
                    s_tn += tn_h

                    # 2) Overall + Stratified Duplicate-Only Alert Audit (with Dosing-Interval Window!)
                    for a in res["anomalies"]:
                        o1, o2 = a["order_ids"][0], a["order_ids"][1]
                        m1 = order_meta.get(o1, (None, None, "", 6.0))
                        m2 = order_meta.get(o2, (None, None, "", 6.0))
                        p1, w1 = m1[1], m1[3]
                        p2, w2 = m2[1], m2[3]
                        sp1 = emar_admin_spans.get(p1) if p1 is not None else None
                        sp2 = emar_admin_spans.get(p2) if p2 is not None else None
                        alert_total += 1
                        ts_hit = bool(sp1 and sp2 and (sp1[0] <= sp2[1] and sp2[0] <= sp1[1]))
                        dt_hit = bool(sp1 and sp2 and (sp1[0].date() <= sp2[1].date() and sp2[0].date() <= sp1[1].date()))
                        # Pharmacological dosing-interval overlap (catches 08:00 ER single dose + 09:30 Ward double dose!)
                        win_hit = bool(
                            sp1 and sp2 and (
                                sp1[0] <= (sp2[1] + timedelta(hours=w2))
                                and sp2[0] <= (sp1[1] + timedelta(hours=w1))
                            )
                        )
                        if ts_hit:
                            alert_ts_true += 1
                            s_ts_tp += 1
                        else:
                            s_ts_fp += 1
                        if dt_hit:
                            alert_date_true += 1
                        else:
                            s_dt_fp += 1

                        if a["type"] in DUP_TYPES:
                            dup_alert_total += 1
                            s_dup_den += 1
                            if ts_hit:
                                dup_ts_true += 1
                            else:
                                s_dup_ts_fp += 1
                            if win_hit:
                                dup_win_true += 1
                                s_dup_win_tp += 1
                            else:
                                s_dup_win_fp += 1
                        else:
                            non_dup_titration_prn_total += 1

            ps_pdays.append(s_pdays)
            ps_anm.append(s_anm)
            ps_edc.append(s_edc)
            ps_ghost_num.append(s_ghost)
            ps_ghost_den.append(s_checked)
            if not is_emar_reference_mode:
                ps_dd_tp.append(s_tp)
                ps_dd_fp.append(s_fp)
                ps_dd_fn.append(s_fn)
                ps_dd_tn.append(s_tn)
                ps_ts_tp_num.append(s_ts_tp)
                ps_ts_fp_num.append(s_ts_fp)
                ps_date_fp_num.append(s_dt_fp)
                ps_alert_den.append(s_anm)
                ps_dup_ts_fp_num.append(s_dup_ts_fp)
                ps_dup_win_fp_num.append(s_dup_win_fp)
                ps_dup_win_tp_num.append(s_dup_win_tp)
                ps_dup_den.append(s_dup_den)

        alerts_per_100_pdays = round(100.0 * total_anomalies / max(subset_patient_days, 1), 2)
        alerts_per_100_pdays_ci = _bootstrap_ci_ratio(ps_anm, ps_pdays, scale=100.0)
        edc_per_100_pdays = round(100.0 * total_edc / max(subset_patient_days, 1), 2)
        ghost_pct = round(100.0 * ghost_past_disch_rows / max(total_checked_disch_rows, 1), 2)
        ghost_ci = _bootstrap_ci_ratio(ps_ghost_num, ps_ghost_den, scale=100.0)

        out: Dict = {
            "stage_id": stage_id,
            "stage": stage_name,
            "is_reference_standard": is_emar_reference_mode,
            "fixed_cohort_subjects": len(subset_subjects),
            "fixed_cohort_admissions": len(hadms_subset),
            "fixed_cohort_patient_days": subset_patient_days,
            "evaluated_orders": total_orders,
            "proposed_edc_rows": total_edc,
            "edc_rows_per_100_patient_days": edc_per_100_pdays,
            "total_anomalies": total_anomalies,
            "alerts_per_100_patient_days": alerts_per_100_pdays,
            "alerts_per_100_patient_days_95ci": alerts_per_100_pdays_ci,
            "anomaly_type_counts": dict(type_counts),
            "post_discharge_ghost_edc_pct": ghost_pct,
            "post_discharge_ghost_edc_95ci": ghost_ci,
        }

        if not is_emar_reference_mode:
            sum_tp = sum(ps_dd_tp)
            sum_fp = sum(ps_dd_fp)
            sum_fn = sum(ps_dd_fn)
            sum_tn = sum(ps_dd_tn)
            dd_sens = round(100.0 * sum_tp / max(sum_tp + sum_fn, 1), 2)
            dd_ppv = round(100.0 * sum_tp / max(sum_tp + sum_fp, 1), 2)
            dd_f1 = round(100.0 * (2.0 * sum_tp) / max(2.0 * sum_tp + sum_fp + sum_fn, 1), 2)
            tot_grid = sum_tp + sum_fp + sum_fn + sum_tn
            po = (sum_tp + sum_tn) / max(tot_grid, 1)
            pe = ((sum_tp + sum_fp) * (sum_tp + sum_fn) + (sum_fn + sum_tn) * (sum_fp + sum_tn)) / max(tot_grid * tot_grid, 1)
            dd_kappa = round((po - pe) / (1.0 - pe), 4) if pe < 1.0 else 0.0

            ts_ppv = round(100.0 * alert_ts_true / max(alert_total, 1), 2)
            ts_false_pct = round(100.0 - ts_ppv, 2)
            date_false_pct = round(100.0 * (alert_total - alert_date_true) / max(alert_total, 1), 2)

            dup_ts_false_pct = round(100.0 * (dup_alert_total - dup_ts_true) / max(dup_alert_total, 1), 2)
            dup_win_true_pct = round(100.0 * dup_win_true / max(dup_alert_total, 1), 2)
            dup_win_false_pct = round(100.0 - dup_win_true_pct, 2)

            out["drug_day_vs_independent_emar"] = {
                "grid_level": "Per-Admission (hadm_id) Grid — Zero Cross-Readmission O(K^2) TN Inflation",
                "sensitivity_pct": dd_sens,
                "sensitivity_95ci": _bootstrap_ci_ratio(ps_dd_tp, [a + b for a, b in zip(ps_dd_tp, ps_dd_fn)]),
                "ppv_pct": dd_ppv,
                "ppv_95ci": _bootstrap_ci_ratio(ps_dd_tp, [a + b for a, b in zip(ps_dd_tp, ps_dd_fp)]),
                "over_exposure_rate_pct": round(100.0 - dd_ppv, 2),
                "f1_pct": dd_f1,
                "f1_95ci": _bootstrap_ci_f1(ps_dd_tp, ps_dd_fp, ps_dd_fn),
                "cohens_kappa": dd_kappa,
                "cohens_kappa_95ci": _bootstrap_ci_kappa(ps_dd_tp, ps_dd_fp, ps_dd_fn, ps_dd_tn),
            }
            out["alert_audit_vs_independent_emar"] = {
                "audited_alerts": alert_total,
                "timestamp_concurrent_true": alert_ts_true,
                "timestamp_ppv_pct": ts_ppv,
                "timestamp_ppv_95ci": _bootstrap_ci_ratio(ps_ts_tp_num, ps_alert_den),
                "timestamp_false_overlap_pct": ts_false_pct,
                "timestamp_false_overlap_95ci": _bootstrap_ci_ratio(ps_ts_fp_num, ps_alert_den),
                "calendar_day_false_overlap_pct": date_false_pct,
                "calendar_day_false_overlap_95ci": _bootstrap_ci_ratio(ps_date_fp_num, ps_alert_den),
                "duplicate_alerts_only": {
                    "audited_duplicate_alerts": dup_alert_total,
                    "non_duplicate_titration_prn_alerts": non_dup_titration_prn_total,
                    "timestamp_false_overlap_pct": dup_ts_false_pct,
                    "timestamp_false_overlap_95ci": _bootstrap_ci_ratio(ps_dup_ts_fp_num, ps_dup_den),
                    "dosing_window_concurrent_pct": dup_win_true_pct,
                    "dosing_window_concurrent_95ci": _bootstrap_ci_ratio(ps_dup_win_tp_num, ps_dup_den),
                    "dosing_window_false_overlap_pct": dup_win_false_pct,
                    "dosing_window_false_overlap_95ci": _bootstrap_ci_ratio(ps_dup_win_fp_num, ps_dup_den),
                },
            }
        else:
            out["drug_day_vs_independent_emar"] = None
            out["alert_audit_vs_independent_emar"] = None

        return out

    def _run_4row_study(hadms_subset: List[int]) -> Dict:
        sa = _run_fixed_cohort_stage(
            hadms_subset,
            "stage_a_cpoe_naive",
            "Stage A: CPOE Only (Raw Unfiltered Orders, Naive Overlap)",
            use_athena=False, use_pharmacy=False, use_fixed_engine=False, is_emar_reference_mode=False,
        )
        sb = _run_fixed_cohort_stage(
            hadms_subset,
            "stage_b_athena_pharm",
            "Stage B: + OHDSI Athena (Multi-Ingr NDC→ATC) & Pharmacy Clean",
            use_athena=True, use_pharmacy=True, use_fixed_engine=False, is_emar_reference_mode=False,
        )
        sc = _run_fixed_cohort_stage(
            hadms_subset,
            "stage_c_adt_inpatient_engine",
            "Stage C: + Fixed ADT Transfers & Inpatient State Machine (CPOE-Only)",
            use_athena=True, use_pharmacy=True, use_fixed_engine=True, is_emar_reference_mode=False,
        )
        ref = _run_fixed_cohort_stage(
            hadms_subset,
            "ref_emar_operational",
            "Reference: Bedside eMAR-Defined Exposure (Operational Workload Only)",
            use_athena=True, use_pharmacy=True, use_fixed_engine=True, is_emar_reference_mode=True,
        )
        chg = round(
            100.0 * (sc["alerts_per_100_patient_days"] - sa["alerts_per_100_patient_days"])
            / max(sa["alerts_per_100_patient_days"], 1e-6),
            1,
        )
        return {
            "fixed_cohort_subjects": sa["fixed_cohort_subjects"],
            "fixed_cohort_admissions": sa["fixed_cohort_admissions"],
            "fixed_cohort_patient_days": sa["fixed_cohort_patient_days"],
            "cpoe_stages": [sa, sb, sc],
            "emar_operational_reference": ref,
            "cpoe_stage_a_to_c_alert_rate_change_pct": chg,
        }

    primary_study = _run_4row_study(fixed_emar_hadms)
    test_2020_2022_study = _run_4row_study(test_2020_2022_hadms)
    primary_study["test_2020_2022_stratified"] = test_2020_2022_study

    result = {
        "dua_compliance": "100% Offline Local Streaming — Zero PHI, Zero subject_id/hadm_id, Zero Raw Note Text Exported",
        "study_design": (
            "Non-Circular Admission-Level (hadm_id) CPOE vs. Independent Bedside eMAR Exposure Misclassification Study "
            "(eMAR-Verified Admissions Only, Admission-Level Kappa Grid, Stratified Duplicate Alert Audit + 2020-2022 Test Window; "
            "1,000x Patient-Cluster Bootstrap 95% CIs)"
        ),
        "dataset_versions": {
            "mimic_iv": "MIMIC-IV v3.1",
            "mimic_iv_ed": "MIMIC-IV-ED v2.2" if ed_stats.get("available") else "Not loaded",
            "mimic_iv_note": "MIMIC-IV-Note v2.2" if note_stats.get("available") else "Not loaded",
            "ohdsi_athena": vocab_versions,
        },
        "temporal_split_population": {
            "total_patients_in_mimic_iv": sum(split_total_subjects.values()),
            "train_2008_2016_patients": split_total_subjects["train"],
            "val_2017_2019_patients": split_total_subjects["val"],
            "test_2020_2022_patients": split_total_subjects["test"],
            "cohort_multi_transfer_subjects_with_rx": len(active_subjects),
            "fixed_emar_reference_subjects": len(fixed_emar_subjects),
            "fixed_emar_reference_admissions": len(fixed_emar_hadms),
            "fixed_emar_reference_patient_days": fixed_total_patient_days,
            "cohort_by_split": {
                "train_2008_2016": len(active_subjects & selected_by_split["train"]),
                "val_2017_2019": len(active_subjects & selected_by_split["val"]),
                "test_2020_2022": len(active_subjects & selected_by_split["test"]),
            },
            "cohort_admissions": len(cohort_hadms),
            "subject_overlap": 0,
            "real_temporal_shift": {
                "icd10_pct_2008_2016": round(100.0 * dx_ver_by_split["train"]["10"] / max(sum(dx_ver_by_split["train"].values()), 1), 1),
                "icd10_pct_2017_2019": round(100.0 * dx_ver_by_split["val"]["10"] / max(sum(dx_ver_by_split["val"].values()), 1), 1),
                "icd10_pct_2020_2022": round(100.0 * dx_ver_by_split["test"]["10"] / max(sum(dx_ver_by_split["test"].values()), 1), 1),
                "emar_subject_coverage_2008_2016_pct": round(100.0 * len(subjects_with_emar & selected_by_split["train"]) / max(len(selected_by_split["train"]), 1), 1),
                "emar_subject_coverage_2017_2019_pct": round(100.0 * len(subjects_with_emar & selected_by_split["val"]) / max(len(selected_by_split["val"]), 1), 1),
                "emar_subject_coverage_2020_2022_pct": round(100.0 * len(subjects_with_emar & selected_by_split["test"]) / max(len(selected_by_split["test"]), 1), 1),
            },
        },
        "terminology_coverage_1m_audit": {
            "sampling_note": "First 1,000,000 rows of hosp/prescriptions.csv.gz (subject_id-ordered scan; free-text dict vs. US NDC lookup are distinct tasks — Taiwan deployment maps via NHI 10-digit drug codes).",
            "prescriptions_scanned": pop_rows,
            "main_prescriptions_scanned": pop_main_rows,
            "local_dict_families": len(DRUG_CATALOG),
            "manual_dict_main_coverage_pct": round(100.0 * pop_fixed_dict_mapped_main / max(pop_main_rows, 1), 2),
            "athena_rxnorm_main_coverage_pct": round(100.0 * athena_mapped_main_rows / max(pop_main_rows, 1), 2),
            "athena_rxnorm_of_valid_ndc_pct": round(100.0 * athena_mapped_main_rows / max(main_with_valid_ndc, 1), 2),
            "athena_who_atc_main_coverage_pct": round(100.0 * athena_atc_main_rows / max(pop_main_rows, 1), 2),
            "athena_multi_ingredient_combo_rows": athena_combo_main_rows,
            "athena_multi_ingredient_combo_pct": round(100.0 * athena_combo_main_rows / max(athena_mapped_main_rows, 1), 2),
            "known_5_substring_regression_checks": dict(pop_fp_checks),
            "known_5_substring_regression_total": sum(pop_fp_checks.values()),
        },
        "cpoe_vs_independent_emar_study": primary_study,
        "mimic_iv_ed_linkage": ed_stats,
        "mimic_iv_note_audit": note_stats,
        "runtime_seconds": round(time.time() - t_start, 1),
    }

    if update_eval_json:
        root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        eval_path = os.path.join(root_dir, "web", "src", "data", "evaluationResults.json")
        with open(eval_path, "r", encoding="utf-8") as f:
            eval_data = json.load(f)
        eval_data["mimic_iv_external_validation"] = result
        with open(eval_path, "w", encoding="utf-8") as f:
            json.dump(eval_data, f, ensure_ascii=False, indent=2)
        print(f"Updated anonymous aggregate non-circular external validation -> {eval_path}", flush=True)

    print("\n=== Non-Circular MIMIC-IV v3.1 + OHDSI Athena + ED + Note Summary (100% Anonymous) ===")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="DUA-Compliant Non-Circular MIMIC-IV v3.1 + Athena + ED + Note Validation")
    parser.add_argument("--mimic-zip", required=True)
    parser.add_argument("--athena-zip", required=True)
    parser.add_argument("--ed-zip", default=None)
    parser.add_argument("--note-zip", default=None)
    parser.add_argument("--per-window-n", type=int, default=320)
    parser.add_argument("--max-scan-rx", type=int, default=1_000_000)
    parser.add_argument("--no-update-eval-json", action="store_true")
    args = parser.parse_args()

    run_validation(
        mimic_zip=args.mimic_zip,
        athena_zip=args.athena_zip,
        ed_zip=args.ed_zip,
        note_zip=args.note_zip,
        per_window_n=args.per_window_n,
        max_scan_rx=args.max_scan_rx,
        update_eval_json=not args.no_update_eval_json,
    )
