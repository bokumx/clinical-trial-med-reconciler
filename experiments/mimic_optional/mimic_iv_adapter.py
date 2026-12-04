"""
MIMIC-IV v3.1 (hosp/prescriptions.csv + hosp/patients.csv + hosp/transfers.csv) Local Adapter
with Zero-Leakage Patient-Level & Temporal Train / Validation / Test Splitting.

PhysioNet Data Use Agreement (DUA) Compliance Notice:
  Per the PhysioNet Credentialed Health Data Use Agreement, raw MIMIC-IV patient records
  MUST NOT be redistributed or uploaded to public GitHub repositories.
  This script is 100% code-only for local offline use by credentialed PhysioNet researchers.

Supported Split Modes (Guarantees 0 subject_id overlap across Train / Validation / Test):
  1. patient_group : 70% Train / 15% Validation / 15% Test strictly grouped by subject_id.
  2. temporal      : Uses MIMIC-IV v3.1 hosp/patients.csv `anchor_year_group`:
                       - Train      : 2008 - 2016
                       - Validation : 2017 - 2019
                       - Test       : 2020 - 2022 (Held-out future temporal test cohort)

Examples:
  # Extract one subject for browser workbench preview
  python ml_pipeline/mimic_iv_adapter.py \
      --prescriptions /path/to/hosp/prescriptions.csv.gz \
      --subject-id 10000032 --out ./local_subject_orders.csv

  # Create leakage-free Patient-Level Train/Val/Test splits
  python ml_pipeline/mimic_iv_adapter.py \
      --prescriptions /path/to/hosp/prescriptions.csv.gz \
      --split-mode patient_group --out-dir ./local_mimic_splits

  # Create leakage-free Temporal Train/Val/Test splits via anchor_year_group
  python ml_pipeline/mimic_iv_adapter.py \
      --prescriptions /path/to/hosp/prescriptions.csv.gz \
      --patients /path/to/hosp/patients.csv.gz \
      --split-mode temporal --out-dir ./local_mimic_temporal_splits
"""

import argparse
import json
import os
from datetime import datetime
from typing import Dict, Optional, Tuple

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit


def _parse_ts(val) -> Optional[datetime]:
    if pd.isna(val):
        return None
    s = str(val).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:26], fmt)
        except ValueError:
            continue
    return None


def _doses_to_freq(doses_per_24h, pharmacy_freq: Optional[str] = None) -> str:
    if pharmacy_freq and not pd.isna(pharmacy_freq):
        pf = str(pharmacy_freq).strip().upper()
        if pf:
            return pf
    if pd.isna(doses_per_24h):
        return "UNKNOWN"
    try:
        d = float(doses_per_24h)
    except (TypeError, ValueError):
        return "UNKNOWN"
    if d <= 0:
        return "PRN"
    if abs(d - 1.0) < 0.2:
        return "QD"
    if abs(d - 2.0) < 0.2:
        return "BID"
    if abs(d - 3.0) < 0.2:
        return "TID"
    if abs(d - 4.0) < 0.2:
        return "QID"
    return f"Q{max(int(round(24 / d)), 1)}H"


def verify_zero_subject_leakage(
    train_df: pd.DataFrame, val_df: pd.DataFrame, test_df: pd.DataFrame
) -> Dict[str, int]:
    """Hard assertion guaranteeing 0 shared subject_ids across Train, Validation, and Test."""
    s_tr = set(train_df["subject_id"].unique()) if not train_df.empty else set()
    s_va = set(val_df["subject_id"].unique()) if not val_df.empty else set()
    s_te = set(test_df["subject_id"].unique()) if not test_df.empty else set()

    assert len(s_tr & s_va) == 0, f"Patient leakage detected between Train and Val: {len(s_tr & s_va)} subjects"
    assert len(s_tr & s_te) == 0, f"Patient leakage detected between Train and Test: {len(s_tr & s_te)} subjects"
    assert len(s_va & s_te) == 0, f"Patient leakage detected between Val and Test: {len(s_va & s_te)} subjects"

    return {
        "train_subjects": len(s_tr),
        "val_subjects": len(s_va),
        "test_subjects": len(s_te),
        "train_rows": len(train_df),
        "val_rows": len(val_df),
        "test_rows": len(test_df),
        "overlap_subjects": 0,
    }


def split_mimic_patient_group(
    df: pd.DataFrame,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    seed: int = 42,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict]:
    """
    Split MIMIC-IV prescriptions strictly by subject_id (70% / 15% / 15%) using GroupShuffleSplit.
    All hospitalizations and medication rows for any subject stay exclusively in one split.
    """
    if "subject_id" not in df.columns:
        raise ValueError("DataFrame must contain a 'subject_id' column for patient-level splitting.")

    df = df.reset_index(drop=True)
    holdout_ratio = round(1.0 - train_ratio, 6)
    gss1 = GroupShuffleSplit(n_splits=1, test_size=holdout_ratio, random_state=seed)
    train_idx, holdout_idx = next(gss1.split(df, groups=df["subject_id"]))

    train_df = df.iloc[train_idx].copy()
    holdout_df = df.iloc[holdout_idx].copy().reset_index(drop=True)

    test_share_of_holdout = round((1.0 - train_ratio - val_ratio) / holdout_ratio, 6)
    gss2 = GroupShuffleSplit(n_splits=1, test_size=test_share_of_holdout, random_state=seed + 1)
    val_idx, test_idx = next(gss2.split(holdout_df, groups=holdout_df["subject_id"]))

    val_df = holdout_df.iloc[val_idx].copy()
    test_df = holdout_df.iloc[test_idx].copy()

    stats = verify_zero_subject_leakage(train_df, val_df, test_df)
    stats["split_mode"] = "patient_group"
    stats["seed"] = seed
    return train_df, val_df, test_df, stats


def _anchor_group_to_split(year_group: str) -> str:
    """Map MIMIC-IV v3.1 patients.anchor_year_group to Train / Validation / Test."""
    s = str(year_group or "").strip()
    if any(y in s for y in ("2020", "2021", "2022")):
        return "test"
    if any(y in s for y in ("2017", "2018", "2019")):
        return "val"
    return "train"


def split_mimic_temporal(
    prescriptions_df: pd.DataFrame,
    patients_df: pd.DataFrame,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict]:
    """
    Temporal Split using MIMIC-IV v3.1 hosp/patients.csv `anchor_year_group`:
      - Train      : 2008 - 2016
      - Validation : 2017 - 2019
      - Test       : 2020 - 2022
    Each subject_id maps uniquely via patients.csv, guaranteeing 0 subject overlap across splits.
    """
    if "subject_id" not in patients_df.columns or "anchor_year_group" not in patients_df.columns:
        raise ValueError("patients_df must contain 'subject_id' and 'anchor_year_group' columns.")

    subj_map = (
        patients_df[["subject_id", "anchor_year_group"]]
        .drop_duplicates(subset=["subject_id"], keep="first")
        .copy()
    )
    subj_map["split"] = subj_map["anchor_year_group"].apply(_anchor_group_to_split)

    merged = prescriptions_df.merge(subj_map[["subject_id", "anchor_year_group", "split"]], on="subject_id", how="inner")
    train_df = merged[merged["split"] == "train"].drop(columns=["split"]).copy()
    val_df = merged[merged["split"] == "val"].drop(columns=["split"]).copy()
    test_df = merged[merged["split"] == "test"].drop(columns=["split"]).copy()

    stats = verify_zero_subject_leakage(train_df, val_df, test_df)
    stats["split_mode"] = "temporal_anchor_year_group"
    stats["temporal_windows"] = {
        "train": "2008 - 2016",
        "val": "2017 - 2019",
        "test": "2020 - 2022",
    }
    return train_df, val_df, test_df, stats


def _build_transfer_index(
    transfers_path: str,
    subject_id: Optional[int] = None,
    hadm_id: Optional[int] = None,
) -> Dict:
    """
    Build O(1) hadm_id -> sorted careunit intervals index.
    Explicitly excludes 'discharge' events (which have outtime=None and otherwise short-circuit careunit lookup)
    and sorts by intime ascending.
    """
    index: Dict = {}
    for chunk in pd.read_csv(transfers_path, chunksize=250_000, low_memory=False):
        if subject_id is not None:
            chunk = chunk[chunk["subject_id"] == subject_id]
        if hadm_id is not None:
            chunk = chunk[chunk["hadm_id"] == hadm_id]
        if chunk.empty:
            continue
        if "eventtype" in chunk.columns:
            chunk = chunk[chunk["eventtype"].astype(str).str.lower() != "discharge"]
        for _, tr in chunk.iterrows():
            hid = tr.get("hadm_id")
            if pd.isna(hid):
                continue
            in_t = _parse_ts(tr.get("intime"))
            if in_t is None:
                continue
            out_t = _parse_ts(tr.get("outtime"))
            cu = str(tr.get("careunit") or "").strip()
            index.setdefault(int(hid), []).append((in_t, out_t, cu))
    for hid in index:
        index[hid].sort(key=lambda x: x[0])
    return index


def _build_pharmacy_freq_index(
    pharmacy_path: str,
    subject_id: Optional[int] = None,
    hadm_id: Optional[int] = None,
) -> Dict:
    """Build O(1) pharmacy_id -> (frequency, status) lookup using chunked streaming."""
    index: Dict = {}
    usecols = [c for c in ("subject_id", "hadm_id", "pharmacy_id", "frequency", "status")]
    for chunk in pd.read_csv(pharmacy_path, usecols=lambda c: c in usecols, chunksize=250_000, low_memory=False):
        if subject_id is not None and "subject_id" in chunk.columns:
            chunk = chunk[chunk["subject_id"] == subject_id]
        if hadm_id is not None and "hadm_id" in chunk.columns:
            chunk = chunk[chunk["hadm_id"] == hadm_id]
        if chunk.empty:
            continue
        for _, r in chunk.iterrows():
            pid = r.get("pharmacy_id")
            if pd.isna(pid):
                continue
            index[int(pid)] = (r.get("frequency"), r.get("status"))
    return index


def convert_mimic_prescriptions(
    prescriptions_path: str,
    subject_id: Optional[int] = None,
    hadm_id: Optional[int] = None,
    transfers_path: Optional[str] = None,
    pharmacy_path: Optional[str] = None,
    exclude_base_fluids: bool = True,
    exclude_negative_duration: bool = True,
    out_csv: Optional[str] = None,
    chunksize: int = 200_000,
) -> pd.DataFrame:
    """
    Stream-convert MIMIC-IV v3.1 prescriptions.csv(.gz) in bounded memory (O(chunksize)),
    with O(1) indexed careunit lookup (fixing discharge outtime bug), optional pharmacy.csv(.gz)
    frequency enrichment, BASE fluid & negative-duration filtering, and collision-free order_id.
    """
    transfer_idx = _build_transfer_index(transfers_path, subject_id, hadm_id) if transfers_path else {}
    pharmacy_idx = _build_pharmacy_freq_index(pharmacy_path, subject_id, hadm_id) if pharmacy_path else {}

    rows = []
    global_row_idx = 0
    for chunk in pd.read_csv(prescriptions_path, chunksize=chunksize, low_memory=False):
        if subject_id is not None:
            chunk = chunk[chunk["subject_id"] == subject_id]
        if hadm_id is not None:
            chunk = chunk[chunk["hadm_id"] == hadm_id]
        if chunk.empty:
            continue
        if exclude_base_fluids and "drug_type" in chunk.columns:
            chunk = chunk[chunk["drug_type"].astype(str).str.upper() != "BASE"]

        for _, r in chunk.iterrows():
            global_row_idx += 1
            st = _parse_ts(r.get("starttime"))
            et = _parse_ts(r.get("stoptime"))
            if st is None:
                continue
            if et is not None and et < st:
                if exclude_negative_duration:
                    continue
                days_supply = 1
            else:
                days_supply = max((et.date() - st.date()).days + 1, 1) if et else 1

            setting = "WARD"
            dept = "Inpatient Ward"
            hid = r.get("hadm_id")
            if transfer_idx and not pd.isna(hid):
                for in_t, out_t, cu in transfer_idx.get(int(hid), []):
                    if in_t <= st and (out_t is None or st <= out_t):
                        dept = cu or dept
                        cu_low = cu.lower()
                        if "emergency" in cu_low:
                            setting = "ER"
                        elif "icu" in cu_low or "ccu" in cu_low or "intensive" in cu_low:
                            setting = "ICU"
                        else:
                            setting = "WARD"
                        break

            pid = r.get("pharmacy_id")
            pharm_freq = None
            if pharmacy_idx and not pd.isna(pid):
                pharm_freq = pharmacy_idx.get(int(pid), (None, None))[0]

            dose_val = "" if pd.isna(r.get("dose_val_rx")) else str(r.get("dose_val_rx")).strip()
            dose_unit = "" if pd.isna(r.get("dose_unit_rx")) else str(r.get("dose_unit_rx")).strip()
            dose_str = f"{dose_val} {dose_unit}".strip() or "1 unit"
            dtype_tag = str(r.get("drug_type") or "MAIN").strip().upper()
            order_id = f"MIMIC-{int(pid)}-{dtype_tag}-{global_row_idx}" if not pd.isna(pid) else f"MIMIC-ROW-{global_row_idx}"

            rows.append(
                {
                    "subject_id": r.get("subject_id"),
                    "hadm_id": hid,
                    "order_id": order_id,
                    "drug_name_raw": str(r.get("drug") or "").strip(),
                    "ndc": "" if pd.isna(r.get("ndc")) else str(r.get("ndc")).strip(),
                    "gsn": "" if pd.isna(r.get("gsn")) else str(r.get("gsn")).strip(),
                    "dose": dose_str,
                    "frequency": _doses_to_freq(r.get("doses_per_24_hrs"), pharm_freq),
                    "route": "" if pd.isna(r.get("route")) else str(r.get("route")).strip(),
                    "start_date": st.strftime("%Y-%m-%d"),
                    "days_supply": days_supply,
                    "care_setting": setting,
                    "prescriber_dept": dept,
                }
            )

    out_df = pd.DataFrame(rows)
    if out_csv:
        out_df.to_csv(out_csv, index=False, encoding="utf-8-sig")
        print(f"Converted {len(out_df)} MIMIC-IV v3.1 prescription rows -> {out_csv}")
    return out_df


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="MIMIC-IV v3.1 Local Adapter & Zero-Leakage Train/Val/Test Splitter"
    )
    parser.add_argument("--prescriptions", required=True, help="Path to local hosp/prescriptions.csv(.gz)")
    parser.add_argument("--patients", default=None, help="Path to local hosp/patients.csv(.gz) (required for temporal split)")
    parser.add_argument("--transfers", default=None, help="Optional path to local hosp/transfers.csv(.gz)")
    parser.add_argument("--pharmacy", default=None, help="Optional path to local hosp/pharmacy.csv(.gz) for PRN/STAT frequencies")
    parser.add_argument("--subject-id", type=int, default=None, help="Filter single subject_id for workbench upload")
    parser.add_argument("--hadm-id", type=int, default=None, help="Filter single hadm_id")
    parser.add_argument(
        "--split-mode",
        choices=["none", "patient_group", "temporal"],
        default="none",
        help="Generate zero-leakage Train / Validation / Test splits",
    )
    parser.add_argument("--out", default="mimic_converted_orders.csv", help="Output CSV path when split-mode=none")
    parser.add_argument("--out-dir", default="./local_mimic_splits", help="Output directory when split-mode != none")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for patient_group split")
    args = parser.parse_args()

    converted = convert_mimic_prescriptions(
        args.prescriptions,
        subject_id=args.subject_id,
        hadm_id=args.hadm_id,
        transfers_path=args.transfers,
        pharmacy_path=args.pharmacy,
        out_csv=args.out if args.split_mode == "none" else None,
    )

    if args.split_mode != "none":
        os.makedirs(args.out_dir, exist_ok=True)
        if args.split_mode == "patient_group":
            tr_df, va_df, te_df, manifest = split_mimic_patient_group(converted, seed=args.seed)
        else:
            if not args.patients:
                raise SystemExit("ERROR: --patients /path/to/hosp/patients.csv.gz is required for --split-mode temporal")
            pat_df = pd.read_csv(args.patients, low_memory=False)
            tr_df, va_df, te_df, manifest = split_mimic_temporal(converted, pat_df)

        tr_df.to_csv(os.path.join(args.out_dir, "train_orders.csv"), index=False, encoding="utf-8-sig")
        va_df.to_csv(os.path.join(args.out_dir, "val_orders.csv"), index=False, encoding="utf-8-sig")
        te_df.to_csv(os.path.join(args.out_dir, "test_orders.csv"), index=False, encoding="utf-8-sig")
        with open(os.path.join(args.out_dir, "split_manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        print("Zero-leakage MIMIC-IV v3.1 split completed:", json.dumps(manifest, indent=2))
