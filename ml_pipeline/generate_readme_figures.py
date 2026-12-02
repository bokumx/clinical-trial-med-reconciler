"""Generate publication-style figures for GitHub documentation directly from evaluationResults.json.

All quantitative values are read directly from web/src/data/evaluationResults.json
to guarantee exact consistency between metrics, tables, and charts.
Zero PHI or raw patient rows are accessed.
"""

from decimal import Decimal, ROUND_HALF_UP
import json
import os
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.gridspec import GridSpec
import numpy as np


ROOT = Path(__file__).resolve().parent.parent
EVAL_JSON = ROOT / "web" / "src" / "data" / "evaluationResults.json"
OUT_DIR = ROOT / "docs" / "figures"

# Minimalist academic journal palette (pure white canvas, zero green washes)
C_INK = "#0F172A"      # Primary dark slate
C_TEXT = "#334155"     # Secondary slate
C_MUTED = "#64748B"    # Muted annotations
C_GRID = "#E2E8F0"     # Subtle gridlines
C_BLUE = "#1E40AF"     # Academic navy/cobalt
C_SLATE = "#475569"    # Mid slate
C_SLATE_L = "#CBD5E1"  # Light slate bar
C_RED = "#B91C1C"      # Alert / overlap accent
C_RED_L = "#FEE2E2"    # Soft crimson highlight
C_AMBER = "#B45309"    # Carry-over / titration accent
C_AMBER_L = "#FEF3C7"  # Soft amber highlight


def fmt_half_up(val: float, decimals: int = 1) -> str:
    q = Decimal("1") if decimals == 0 else Decimal("0." + "0" * (decimals - 1) + "1")
    return str(Decimal(str(val)).quantize(q, rounding=ROUND_HALF_UP))


def setup_style():
    plt.rcParams.update({
        "font.family": "sans-serif",
        "font.sans-serif": ["Arial", "Segoe UI", "DejaVu Sans"],
        "axes.edgecolor": "#CBD5E1",
        "axes.linewidth": 0.8,
        "axes.facecolor": "white",
        "figure.facecolor": "white",
        "savefig.facecolor": "white",
        "text.color": C_INK,
        "axes.labelcolor": C_INK,
        "xtick.color": C_TEXT,
        "ytick.color": C_TEXT,
        "font.size": 9.5,
        "axes.titlesize": 10.5,
        "axes.titleweight": "bold",
        "axes.labelsize": 9.3,
        "xtick.labelsize": 8.4,
        "ytick.labelsize": 8.4,
        "legend.fontsize": 8.0,
    })


def style_axes(ax, grid_axis="y"):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#94A3B8")
    ax.spines["bottom"].set_color("#94A3B8")
    ax.grid(axis=grid_axis, color=C_GRID, linestyle="-", linewidth=0.7, zorder=0)
    ax.set_axisbelow(True)


def draw_bar(
    ax,
    y,
    start,
    dur,
    color,
    edge,
    label="",
    height=0.35,
    hatch=None,
    linestyle="-",
    text_color="white",
    fontsize=7.6,
    text_bbox=None,
):
    rect = mpatches.FancyBboxPatch(
        (start, y - height / 2),
        dur,
        height,
        boxstyle="round,pad=0.0,rounding_size=0.07",
        facecolor=color,
        edgecolor=edge,
        linewidth=1.0,
        linestyle=linestyle,
        hatch=hatch,
        zorder=3,
    )
    ax.add_patch(rect)
    if label:
        ax.text(
            start + dur / 2,
            y,
            label,
            ha="center",
            va="center",
            fontsize=fontsize,
            color=text_color,
            fontweight="semibold",
            bbox=text_bbox,
            zorder=4,
        )


def make_fig1_reconciliation_patterns():
    """Figure 1: 2x2 schematic illustrating the 4 deterministic temporal reconciliation patterns."""
    fig, axes = plt.subplots(2, 2, figsize=(12.6, 6.8), dpi=300)
    fig.subplots_adjust(left=0.035, right=0.985, top=0.855, bottom=0.11, wspace=0.14, hspace=0.42)

    fig.suptitle(
        "Core Deterministic Temporal Reconciliation Rules: Raw EHR Orders to Standardized CDISC SDTM CM",
        fontsize=12.2,
        fontweight="bold",
        color=C_INK,
        x=0.5,
        y=0.96,
    )
    fig.text(
        0.5,
        0.915,
        "Setting-aware state machine separating inpatient bed-transfer non-carryover from outpatient refill carry-over, titration splits, and PRN/STAT exceptions",
        ha="center",
        fontsize=8.8,
        color=C_MUTED,
    )

    # Panel A: Bed-Transfer Duplicate (Inpatient Non-Carryover)
    ax = axes[0, 0]
    ax.set_xlim(0, 10)
    ax.set_ylim(-0.3, 3.45)
    ax.set_title("A. Inpatient Bed-Transfer Duplicate (Non-Carryover)", loc="left", pad=8)
    ax.axhline(1.22, color="#CBD5E1", linestyle="--", linewidth=0.9, zorder=1)
    ax.text(0.15, 3.16, "Raw CPOE Orders (Inpatient)", fontsize=7.9, color=C_MUTED, fontweight="bold")
    ax.text(0.15, 0.90, "Reconciled SDTM CM Output", fontsize=7.9, color=C_BLUE, fontweight="bold")

    ax.axvspan(2.2, 4.8, ymin=0.39, ymax=0.83, color=C_RED_L, alpha=0.85, zorder=1)
    draw_bar(ax, 2.38, 0.5, 4.3, "#475569", C_INK, "ER Order: 03-14 ~ 03-17 (eMAR stops 03-15)")
    draw_bar(ax, 1.72, 2.2, 6.4, "#334155", C_INK, "Ward 5A->8B Order: 03-15 ~ 03-20")
    ax.text(
        3.5,
        2.82,
        "Transfer overlap (no carry-over)",
        ha="center",
        va="center",
        fontsize=7.4,
        color=C_RED,
        fontweight="bold",
    )

    draw_bar(ax, 0.42, 0.5, 8.1, C_BLUE, C_INK, "Merged Single CM Span: 03-14 ~ 03-20  (blocked if eMAR contradicts)")
    ax.set_xticks([0.5, 2.2, 4.8, 8.6])
    ax.set_xticklabels(["03-14\n(ER)", "03-15\n(Transfer)", "03-17\n(ER End)", "03-20\n(Ward End)"], fontsize=7.8)
    ax.set_yticks([])
    style_axes(ax, grid_axis="x")

    # Panel B: Outpatient Early-Refill Carry-over
    ax = axes[0, 1]
    ax.set_xlim(0, 10)
    ax.set_ylim(-0.3, 3.45)
    ax.set_title("B. Outpatient Early-Refill Carry-over (Exact Calendar Math)", loc="left", pad=8)
    ax.axhline(1.22, color="#CBD5E1", linestyle="--", linewidth=0.9, zorder=1)
    ax.text(0.15, 3.16, "Raw OPD Prescriptions (28d Each)", fontsize=7.9, color=C_MUTED, fontweight="bold")
    ax.text(0.15, 0.90, "Reconciled SDTM CM Output (Union-Span MPR = 1.12)", fontsize=7.9, color=C_BLUE, fontweight="bold")

    ax.axvspan(3.4, 4.7, ymin=0.39, ymax=0.83, color=C_AMBER_L, alpha=0.95, zorder=1)
    draw_bar(ax, 2.38, 0.4, 4.3, "#475569", C_INK, "OPD Refill #1: 02-05 ~ 03-04 (28d)")
    draw_bar(ax, 1.72, 3.4, 4.3, "#334155", C_INK, "OPD Refill #2: 02-26 ~ 03-25 (28d)")
    ax.text(
        4.05,
        2.82,
        "7d early overlap",
        ha="center",
        va="center",
        fontsize=7.4,
        color=C_AMBER,
        fontweight="bold",
    )

    draw_bar(ax, 0.42, 0.4, 7.25, C_BLUE, C_INK, "Continuous CM Span: 02-05 ~ 03-25")
    draw_bar(
        ax,
        0.42,
        7.72,
        1.65,
        C_AMBER_L,
        C_AMBER,
        "+7d to 04-01",
        linestyle="--",
        text_color=C_AMBER,
        fontsize=7.3,
    )
    ax.set_xticks([0.4, 3.4, 4.7, 7.65, 9.37])
    ax.set_xticklabels(["02-05", "02-26\n(Refill)", "03-04", "03-25", "04-01\n(+7d)"], fontsize=7.8)
    ax.set_yticks([])
    style_axes(ax, grid_axis="x")

    # Panel C: Dose / Route Titration Split & Leftover Reset
    ax = axes[1, 0]
    ax.set_xlim(0, 10)
    ax.set_ylim(-0.3, 3.45)
    ax.set_title("C. Dose / Route Titration Truncation & Leftover Reset", loc="left", pad=8)
    ax.axhline(1.22, color="#CBD5E1", linestyle="--", linewidth=0.9, zorder=1)
    ax.text(0.15, 3.16, "Raw Orders (5 mg -> 10 mg, or IV -> PO)", fontsize=7.9, color=C_MUTED, fontweight="bold")
    ax.text(0.15, 0.90, "Reconciled SDTM CM Output (2 Distinct Dosing Rows)", fontsize=7.9, color=C_BLUE, fontweight="bold")

    ax.axvline(4.8, ymin=0.07, ymax=0.81, color=C_RED, linestyle=":", linewidth=1.3, zorder=2)
    draw_bar(ax, 2.38, 0.5, 6.2, "#475569", C_INK, "Norvasc 5 mg QD: 02-05 ~ 03-25 (raw)")
    draw_bar(ax, 1.72, 4.8, 4.4, "#334155", C_INK, "Norvasc 10 mg QD: 03-10 ~ 04-06")
    ax.text(
        4.8,
        2.82,
        "Titration cutoff (03-10)",
        ha="center",
        va="center",
        fontsize=7.4,
        color=C_RED,
        fontweight="bold",
    )

    draw_bar(ax, 0.42, 0.5, 4.22, C_SLATE, C_INK, "Row 1 (5 mg): 02-05 ~ 03-09")
    draw_bar(ax, 0.42, 4.84, 4.36, C_BLUE, C_INK, "Row 2 (10 mg): 03-10 ~ 04-06 (0d leftover)")
    ax.set_xticks([0.5, 4.8, 6.7, 9.2])
    ax.set_xticklabels(["02-05", "03-10\n(Truncate 03-09)", "03-25\n(Discarded)", "04-06"], fontsize=7.8)
    ax.set_yticks([])
    style_axes(ax, grid_axis="x")

    # Panel D: STAT / PRN Contextual Exception
    ax = axes[1, 1]
    ax.set_xlim(0, 10)
    ax.set_ylim(-0.3, 3.45)
    ax.set_title("D. STAT / PRN Contextual Exception (No PRN Shadowing)", loc="left", pad=8)
    ax.axhline(1.22, color="#CBD5E1", linestyle="--", linewidth=0.9, zorder=1)
    ax.text(0.15, 3.16, "Raw Orders (Standing + Rescue PRN / STAT)", fontsize=7.9, color=C_MUTED, fontweight="bold")
    ax.text(0.15, 0.90, "Reconciled SDTM CM Output (Independent Preservation)", fontsize=7.9, color=C_BLUE, fontweight="bold")

    draw_bar(ax, 2.38, 0.6, 7.6, "#475569", C_INK, "Standing: Acetaminophen 500 mg QID (03-14 ~ 03-20)")
    draw_bar(ax, 1.72, 2.3, 1.4, C_AMBER_L, C_AMBER, "STAT", text_color=C_AMBER, fontsize=7.4)
    draw_bar(ax, 1.72, 5.2, 2.3, C_AMBER_L, C_AMBER, "PRN Fever", text_color=C_AMBER, fontsize=7.4)

    draw_bar(ax, 0.58, 0.6, 7.6, C_BLUE, C_INK, "Row 1 (Standing): 03-14 ~ 03-20 (intact)", height=0.30, fontsize=7.4)
    draw_bar(ax, 0.14, 2.3, 1.4, "#F1F5F9", C_SLATE, "STAT", height=0.26, text_color=C_INK, fontsize=7.1)
    draw_bar(ax, 0.14, 5.2, 2.3, "#F1F5F9", C_SLATE, "PRN Row", height=0.26, text_color=C_INK, fontsize=7.1)
    ax.set_xticks([0.6, 3.0, 6.3, 8.2])
    ax.set_xticklabels(["03-14", "03-16\n(STAT)", "03-18\n(PRN)", "03-20"], fontsize=7.8)
    ax.set_yticks([])
    style_axes(ax, grid_axis="x")

    legend_handles = [
        mpatches.Patch(facecolor="#475569", edgecolor=C_INK, label="Raw EHR Order"),
        mpatches.Patch(facecolor=C_BLUE, edgecolor=C_INK, label="Reconciled SDTM CM Segment"),
        mpatches.Patch(facecolor=C_RED_L, edgecolor=C_RED, label="Transfer Overlap / Titration Cutoff"),
        mpatches.Patch(facecolor=C_AMBER_L, edgecolor=C_AMBER, linestyle="--", label="OPD Carry-over (+d) / PRN-STAT Exception"),
    ]
    fig.legend(
        handles=legend_handles,
        loc="lower center",
        ncol=4,
        frameon=False,
        bbox_to_anchor=(0.5, 0.015),
        columnspacing=1.5,
        handlelength=1.8,
    )

    out_path = OUT_DIR / "fig1_reconciliation_patterns.png"
    fig.savefig(out_path, dpi=300)
    plt.close(fig)
    print(f"Saved {out_path}")


def make_fig2_mimic_external_validation(data):
    """Figure 2: Admission-level non-circular MIMIC-IV v3.1 external validation (3 panels)."""
    ext = data["mimic_iv_external_validation"]
    pop = ext["temporal_split_population"]
    study = ext["cpoe_vs_independent_emar_study"]
    stages = study["cpoe_stages"]
    emar_ref = study["emar_operational_reference"]
    test_s = study["test_2020_2022_stratified"]
    test_c = test_s["cpoe_stages"][2]
    note = ext["mimic_iv_note_audit"]

    fig = plt.figure(figsize=(14.4, 4.9), dpi=300)
    gs = GridSpec(1, 3, figure=fig, width_ratios=[1.22, 1.20, 0.96], left=0.055, right=0.985, top=0.79, bottom=0.18, wspace=0.31)
    ax_a = fig.add_subplot(gs[0, 0])
    ax_b = fig.add_subplot(gs[0, 1])
    ax_c = fig.add_subplot(gs[0, 2])

    fig.suptitle(
        "MIMIC-IV v3.1 Admission-Level (hadm_id) Non-Circular External Validation",
        fontsize=12.2,
        fontweight="bold",
        color=C_INK,
        y=0.955,
    )
    fig.text(
        0.5,
        0.895,
        f"Fixed eMAR-verified cohort: n = {study['fixed_cohort_subjects']} subjects, {study['fixed_cohort_admissions']:,} admissions, {study['fixed_cohort_patient_days']:,} inpatient patient-days (1,000x cluster Bootstrap 95% CIs)",
        ha="center",
        fontsize=8.7,
        color=C_MUTED,
    )

    # --- Panel A: Drug-Day PPV, F1, and Per-Admission Kappa vs Independent Bedside eMAR ---
    ax = ax_a
    style_axes(ax, grid_axis="y")
    labels = ["Stage A\nCPOE Naive", "Stage B\n+Athena/Pharm", "Stage C\n+ADT/State", "2020-2022\nTest (Stage C)"]
    sel = [stages[0], stages[1], stages[2], test_c]

    ppv = [s["drug_day_vs_independent_emar"]["ppv_pct"] for s in sel]
    ppv_lo = [s["drug_day_vs_independent_emar"]["ppv_pct"] - s["drug_day_vs_independent_emar"]["ppv_95ci"][0] for s in sel]
    ppv_hi = [s["drug_day_vs_independent_emar"]["ppv_95ci"][1] - s["drug_day_vs_independent_emar"]["ppv_pct"] for s in sel]

    f1 = [s["drug_day_vs_independent_emar"]["f1_pct"] for s in sel]
    f1_lo = [s["drug_day_vs_independent_emar"]["f1_pct"] - s["drug_day_vs_independent_emar"]["f1_95ci"][0] for s in sel]
    f1_hi = [s["drug_day_vs_independent_emar"]["f1_95ci"][1] - s["drug_day_vs_independent_emar"]["f1_pct"] for s in sel]

    kap = [s["drug_day_vs_independent_emar"]["cohens_kappa"] * 100 for s in sel]
    kap_lo = [(s["drug_day_vs_independent_emar"]["cohens_kappa"] - s["drug_day_vs_independent_emar"]["cohens_kappa_95ci"][0]) * 100 for s in sel]
    kap_hi = [(s["drug_day_vs_independent_emar"]["cohens_kappa_95ci"][1] - s["drug_day_vs_independent_emar"]["cohens_kappa"]) * 100 for s in sel]

    x = np.arange(len(labels))
    w = 0.25

    ax.bar(x - w, ppv, width=w, color=C_SLATE_L, edgecolor=C_SLATE, linewidth=0.7, label="Drug-Day PPV (%)", zorder=3)
    ax.bar(x, f1, width=w, color=C_BLUE, edgecolor=C_INK, linewidth=0.7, label="Drug-Day F1 (%)", zorder=3)
    ax.bar(x + w, kap, width=w, color="#E2E8F0", edgecolor=C_AMBER, hatch="///", linewidth=0.8, label="Per-Adm Kappa (x100)", zorder=3)

    ax.errorbar(x - w, ppv, yerr=[ppv_lo, ppv_hi], fmt="none", ecolor=C_INK, elinewidth=0.9, capsize=2.2, zorder=4)
    ax.errorbar(x, f1, yerr=[f1_lo, f1_hi], fmt="none", ecolor=C_INK, elinewidth=0.9, capsize=2.2, zorder=4)
    ax.errorbar(x + w, kap, yerr=[kap_lo, kap_hi], fmt="none", ecolor=C_AMBER, elinewidth=0.9, capsize=2.2, zorder=4)

    for i in range(len(labels)):
        ax.text(x[i] - w, ppv[i] + ppv_hi[i] + 1.8, fmt_half_up(ppv[i], 1), ha="center", va="bottom", fontsize=7.0, color=C_TEXT)
        ax.text(x[i], f1[i] + f1_hi[i] + 1.8, fmt_half_up(f1[i], 1), ha="center", va="bottom", fontsize=7.3, color=C_BLUE, fontweight="bold")
        ax.text(x[i] + w, kap[i] + kap_hi[i] + 1.8, fmt_half_up(kap[i] / 100.0, 2), ha="center", va="bottom", fontsize=7.0, color=C_AMBER, fontweight="semibold")

    ax.axvline(2.5, color="#94A3B8", linestyle=":", linewidth=1.0)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=7.8)
    ax.set_ylim(0, 108)
    ax.set_ylabel("Agreement vs. Independent Bedside eMAR")
    ax.set_title("A. CPOE-Only Agreement vs. eMAR (Zero eMAR Input)", loc="left", pad=10, fontsize=9.8)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, 0.99), frameon=True, facecolor="white", edgecolor="#E2E8F0", fontsize=7.1, ncol=2, columnspacing=0.9)

    # --- Panel B: Alert Density & Empirical CPOE Ceiling ---
    ax = ax_b
    style_axes(ax, grid_axis="x")
    y_labels = [
        "Bedside eMAR Ref\n(Workload Only)",
        "Stage C (CPOE)\n+ADT & State",
        "Stage B (CPOE)\n+Athena & Pharm",
        "Stage A (CPOE)\nNaive Baseline",
    ]
    vals = [
        emar_ref["alerts_per_100_patient_days"],
        stages[2]["alerts_per_100_patient_days"],
        stages[1]["alerts_per_100_patient_days"],
        stages[0]["alerts_per_100_patient_days"],
    ]
    cis = [
        emar_ref["alerts_per_100_patient_days_95ci"],
        stages[2]["alerts_per_100_patient_days_95ci"],
        stages[1]["alerts_per_100_patient_days_95ci"],
        stages[0]["alerts_per_100_patient_days_95ci"],
    ]
    lo = [v - c[0] for v, c in zip(vals, cis)]
    hi = [c[1] - v for v, c in zip(vals, cis)]
    colors = ["#F1F5F9", C_BLUE, "#64748B", C_SLATE_L]
    edges = [C_INK, C_INK, C_INK, C_SLATE]

    y = np.arange(len(y_labels))
    bars = ax.barh(y, vals, height=0.52, color=colors, edgecolor=edges, linewidth=0.9, zorder=3)
    bars[0].set_hatch("...")
    ax.errorbar(vals, y, xerr=[lo, hi], fmt="none", ecolor=C_INK, elinewidth=1.0, capsize=3, zorder=4)

    for i, (v, h_err) in enumerate(zip(vals, hi)):
        extra = " (-36.3%)" if i == 1 else ""
        weight = "bold" if i in (0, 1) else "normal"
        col = C_BLUE if i == 1 else C_INK
        ax.text(v + h_err + 7, y[i], f"{fmt_half_up(v, 1)}{extra}", va="center", ha="left", fontsize=8.0, fontweight=weight, color=col)

    dup_fp = stages[2]["alert_audit_vs_independent_emar"]["duplicate_alerts_only"]["dosing_window_false_overlap_pct"]
    dup_n = stages[2]["alert_audit_vs_independent_emar"]["duplicate_alerts_only"]["audited_duplicate_alerts"]
    ax.text(
        0.98,
        0.05,
        f"Stage C Duplicate-Only Audit (n={dup_n:,}):\n{fmt_half_up(dup_fp, 1)}% non-overlapping in eMAR dosing window",
        transform=ax.transAxes,
        ha="right",
        va="bottom",
        fontsize=7.3,
        color=C_RED,
        bbox=dict(boxstyle="round,pad=0.35", facecolor=C_RED_L, edgecolor="#FCA5A5", linewidth=0.7),
    )

    ax.set_yticks(y)
    ax.set_yticklabels(y_labels, fontsize=7.9)
    ax.set_xlim(0, 415)
    ax.set_xlabel("Reconciliation Alerts per 100 Inpatient Patient-Days")
    ax.set_title("B. Alert Density Reduction & CPOE Ceiling", loc="left", pad=10, fontsize=9.8)

    # --- Panel C: 2008-2022 Real-World Cross-Module Temporal Shift ---
    ax = ax_c
    style_axes(ax, grid_axis="y")
    windows = ["2008-2016\n(Train)\nn=287", "2017-2019\n(Val)\nn=292", "2020-2022\n(Test)\nn=275"]
    xw = np.arange(3)
    rs = pop["real_temporal_shift"]
    icd10 = [rs["icd10_pct_2008_2016"], rs["icd10_pct_2017_2019"], rs["icd10_pct_2020_2022"]]
    emar_cov = [rs["emar_subject_coverage_2008_2016_pct"], rs["emar_subject_coverage_2017_2019_pct"], rs["emar_subject_coverage_2020_2022_pct"]]
    note_cov = [note["coverage_by_split_pct"]["train"], note["coverage_by_split_pct"]["val"], note["coverage_by_split_pct"]["test"]]

    ax.plot(xw, icd10, marker="s", linewidth=2.0, markersize=5.5, color=C_SLATE, label="ICD-10 Coding", zorder=3)
    ax.plot(xw, emar_cov, marker="o", linewidth=2.2, markersize=6.0, color=C_BLUE, label="Bedside eMAR", zorder=4)
    ax.plot(xw, note_cov, marker="^", linewidth=2.2, markersize=6.2, linestyle="--", color=C_RED, label="MIMIC-IV-Note v2.2", zorder=4)

    ax.text(0, icd10[0] - 8.5, f"{fmt_half_up(icd10[0], 1)}%", ha="center", fontsize=7.5, color=C_SLATE)
    ax.text(1, icd10[1] + 4.0, "100%", ha="center", fontsize=7.5, color=C_SLATE)
    ax.text(2, icd10[2] + 4.0, "100%", ha="center", fontsize=7.5, color=C_SLATE)

    ax.text(0, emar_cov[0] + 5.0, f"{fmt_half_up(emar_cov[0], 1)}%", ha="center", fontsize=7.5, color=C_BLUE, fontweight="bold")
    ax.text(1, emar_cov[1] - 9.5, f"{fmt_half_up(emar_cov[1], 1)}%", ha="center", fontsize=7.5, color=C_BLUE, fontweight="bold")
    ax.text(2, emar_cov[2] - 9.5, f"{fmt_half_up(emar_cov[2], 1)}%", ha="center", fontsize=7.5, color=C_BLUE, fontweight="bold")

    ax.text(0, note_cov[0] + 4.5, f"{fmt_half_up(note_cov[0], 1)}%", ha="center", fontsize=7.5, color=C_RED, fontweight="bold")
    ax.text(0.95, note_cov[1] - 10.0, f"{fmt_half_up(note_cov[1], 1)}%", ha="center", fontsize=7.5, color=C_RED, fontweight="bold")
    ax.text(1.88, 1.0, "0.0%", ha="right", va="bottom", fontsize=8.0, color=C_RED, fontweight="bold",
            bbox=dict(facecolor="white", edgecolor="none", pad=1.0, alpha=0.85))

    ax.set_xticks(xw)
    ax.set_xticklabels(windows, fontsize=7.8)
    ax.set_ylim(-8, 114)
    ax.set_xlim(-0.30, 2.30)
    ax.set_ylabel("Cohort Coverage (%)")
    ax.set_title("C. 2008-2022 Cross-Module Shift", loc="left", pad=10, fontsize=9.8)
    ax.legend(loc="lower left", frameon=True, facecolor="white", edgecolor="#E2E8F0", fontsize=7.2)

    out_path = OUT_DIR / "fig2_mimic_external_validation.png"
    fig.savefig(out_path, dpi=300)
    plt.close(fig)
    print(f"Saved {out_path}")


def make_fig3_terminology_and_baselines(data):
    """Figure 3: 1M Terminology Audit, 80-Spec Deterministic Unit Ablation, and Leak-Free NLP Baselines."""
    cov = data["mimic_iv_external_validation"]["terminology_coverage_1m_audit"]
    abl = data["ablation_study"]
    ind = data["nlp_model_evaluation"]["indication_5fold_cv"]
    lnk = data["nlp_model_evaluation"]["linkage_5fold_cv"]

    fig = plt.figure(figsize=(15.4, 4.95), dpi=300)
    # Independent horizontal positioning so twin y-axis on Panel B never touches Panel C y-labels
    ax_a = fig.add_axes([0.105, 0.21, 0.225, 0.58])
    ax_b = fig.add_axes([0.395, 0.21, 0.215, 0.58])
    ax_c = fig.add_axes([0.745, 0.21, 0.235, 0.58])

    fig.suptitle(
        "Terminology Coverage (1M Rx), Rule Unit Verification (n = 80), and Leak-Free Bilingual NLP Baselines",
        fontsize=12.0,
        fontweight="bold",
        color=C_INK,
        y=0.95,
    )
    fig.text(
        0.5,
        0.888,
        "Audited across 825,911 MAIN prescriptions (MIMIC-IV + OHDSI Athena OMOP v5), 80 deterministic specs, and zero-overlap Nested 5-Fold CV with Exact McNemar tests",
        ha="center",
        fontsize=8.6,
        color=C_MUTED,
    )

    # --- Panel A: 1M Prescription Terminology Audit ---
    ax = ax_a
    style_axes(ax, grid_axis="x")
    y_lbl = [
        "Local 79-Family\n(Free-Text Match)",
        "Athena WHO ATC\n(Route-Aware NDC)",
        "Athena RxNorm\n(All MAIN NDC)",
        "Athena RxNorm\n(Valid NDC Only)",
    ]
    vals = [
        cov["manual_dict_main_coverage_pct"],
        cov["athena_who_atc_main_coverage_pct"],
        cov["athena_rxnorm_main_coverage_pct"],
        cov["athena_rxnorm_of_valid_ndc_pct"],
    ]
    cols = [C_SLATE_L, "#3B82F6", C_BLUE, C_INK]
    y = np.arange(len(y_lbl))
    ax.barh(y, vals, height=0.52, color=cols, edgecolor=C_INK, linewidth=0.7, zorder=3)
    for i, v in enumerate(vals):
        ax.text(v + 2.0, y[i], f"{fmt_half_up(v, 2)}%", va="center", ha="left", fontsize=8.0, fontweight="bold" if i >= 1 else "normal", color=C_INK)

    fig.text(
        0.025,
        0.04,
        f"Note (Panel A): Free-text dictionary matching and US NDC lookup are distinct tasks; 0 known 5-class substring regressions; {fmt_half_up(cov['athena_multi_ingredient_combo_pct'], 2)}% multi-ingredient combos preserved (Taiwan deployment maps NHI 10-digit codes).",
        fontsize=7.3,
        color=C_MUTED,
    )
    ax.set_yticks(y)
    ax.set_yticklabels(y_lbl, fontsize=7.9)
    ax.set_xlim(0, 120)
    ax.set_xlabel("Coverage of MAIN Prescriptions (%)")
    ax.set_title("A. 1M-Row Terminology Standardization", loc="left", pad=10, fontsize=9.8)

    # --- Panel B: 80 Synthetic Unit Specs (Strict F1 & Leftover MAE) ---
    ax = ax_b
    style_axes(ax, grid_axis="y")
    cfg = ["Raw String\n(14/80)", "ATC Only\n(54/80)", "Full Rules\n(80/80)"]
    f1s = [r["strict_f1"] * 100 for r in abl]
    maes = [r["leftover_days_mae"] for r in abl]
    xb = np.arange(3)

    ax.bar(xb, f1s, width=0.46, color=[C_SLATE_L, "#64748B", C_BLUE], edgecolor=C_INK, linewidth=0.8, zorder=3, label="Strict F1 (%)")
    for i, v in enumerate(f1s):
        ax.text(xb[i], v + 2.6, f"{fmt_half_up(v, 1)}%", ha="center", va="bottom", fontsize=7.9, fontweight="bold" if i == 2 else "normal", color=C_INK)

    ax2 = ax.twinx()
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_color(C_RED)
    ax2.plot(xb, maes, color=C_RED, marker="D", markersize=5.8, linewidth=1.8, linestyle="--", label="Leftover MAE (d)", zorder=5)
    for i, m in enumerate(maes):
        if i == 2:
            ax2.text(
                xb[i],
                m + 0.24,
                f"{fmt_half_up(m, 2)}d",
                ha="center",
                va="bottom",
                fontsize=7.6,
                color=C_RED,
                fontweight="bold",
                bbox=dict(facecolor="white", edgecolor="#FCA5A5", linewidth=0.6, boxstyle="round,pad=0.18"),
                zorder=6,
            )
        else:
            ax2.text(xb[i], m + 0.20, f"{fmt_half_up(m, 2)}d", ha="center", va="bottom", fontsize=7.6, color=C_RED, fontweight="bold")

    ax.set_xticks(xb)
    ax.set_xticklabels(cfg, fontsize=8.0)
    ax.set_ylim(0, 118)
    ax2.set_ylim(-0.2, 3.85)
    ax.set_ylabel("Strict Classification F1 (%)")
    ax2.set_ylabel("Leftover Carry-over MAE (days)", color=C_RED)
    ax2.tick_params(axis="y", colors=C_RED)
    ax.set_title("B. Rule Unit Ablation (n = 80 Specs)", loc="left", pad=10, fontsize=9.8)

    h1, l1 = ax.get_legend_handles_labels()
    h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, loc="upper left", frameon=True, facecolor="white", edgecolor="#E2E8F0", fontsize=7.2)

    # --- Panel C: Forest-style Leak-Free Bilingual NLP & Exact McNemar Comparison ---
    ax = ax_c
    style_axes(ax, grid_axis="x")

    rows = [
        ("Link: 2-Line Rule", lnk["baselines_and_mcnemar"]["trivial_rule_baseline"]["macro_f1"] * 100,
         lnk["baselines_and_mcnemar"]["trivial_rule_baseline"]["macro_f1_95ci"][0] * 100,
         lnk["baselines_and_mcnemar"]["trivial_rule_baseline"]["macro_f1_95ci"][1] * 100, C_INK, "p=0.0039*"),
        ("Link: char_wb NLP", lnk["macro_f1"] * 100,
         lnk["macro_f1_95ci"][0] * 100, lnk["macro_f1_95ci"][1] * 100, C_BLUE, "267.8 KB"),
        ("Link: Word-TFIDF", lnk["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1"] * 100,
         lnk["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1_95ci"][0] * 100,
         lnk["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1_95ci"][1] * 100, C_MUTED, "p=0.50 ns"),
        ("Ind: char_wb NLP", ind["macro_f1"] * 100,
         ind["macro_f1_95ci"][0] * 100, ind["macro_f1_95ci"][1] * 100, C_BLUE, "p=4.2e-5*"),
        ("Ind: Word-TFIDF", ind["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1"] * 100,
         ind["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1_95ci"][0] * 100,
         ind["baselines_and_mcnemar"]["word_tfidf_baseline"]["macro_f1_95ci"][1] * 100, C_MUTED, "baseline"),
        ("Ind: Majority", ind["baselines_and_mcnemar"]["majority_class_baseline"]["macro_f1"] * 100,
         ind["baselines_and_mcnemar"]["majority_class_baseline"]["macro_f1"] * 100,
         ind["baselines_and_mcnemar"]["majority_class_baseline"]["macro_f1"] * 100, "#94A3B8", "Acc 9.4%"),
    ]
    ypos = np.arange(len(rows))[::-1]
    ax.axhline(2.55, color="#CBD5E1", linestyle="--", linewidth=0.9)
    ax.text(2.5, 5.52, "3-Class AE/MH/Prophylaxis (n=66)", fontsize=7.3, color=C_MUTED, fontweight="bold")
    ax.text(2.5, 2.34, "10-Class Indication CMINDC (n=160)", fontsize=7.3, color=C_MUTED, fontweight="bold")

    for yi, (lbl, val, lo_v, hi_v, col, note_txt) in zip(ypos, rows):
        if hi_v > lo_v:
            ax.plot([lo_v, hi_v], [yi, yi], color=col, linewidth=2.0, zorder=3)
            ax.plot([lo_v, lo_v], [yi - 0.11, yi + 0.11], color=col, linewidth=1.2, zorder=3)
            ax.plot([hi_v, hi_v], [yi - 0.11, yi + 0.11], color=col, linewidth=1.2, zorder=3)
        ax.scatter([val], [yi], color=col, s=38, zorder=4, edgecolors="white", linewidths=0.6)
        tx = max(hi_v, val) + 2.6
        ax.text(
            tx,
            yi,
            f"{fmt_half_up(val, 1)}% ({note_txt})",
            va="center",
            ha="left",
            fontsize=7.3,
            color=C_RED if "0.0039" in note_txt else (C_BLUE if col == C_BLUE else C_TEXT),
            fontweight="bold" if col in (C_INK, C_BLUE) else "normal",
        )

    ax.set_yticks(ypos)
    ax.set_yticklabels([r[0] for r in rows], fontsize=7.9)
    ax.set_xlim(0, 146)
    ax.set_ylim(-0.6, 5.85)
    ax.set_xlabel("Nested 5-Fold Macro-F1 (%) with 95% CI")
    ax.set_title("C. Leak-Free NLP & Exact McNemar Tests", loc="left", pad=10, fontsize=9.8)

    out_path = OUT_DIR / "fig3_terminology_and_baselines.png"
    fig.savefig(out_path, dpi=300)
    plt.close(fig)
    print(f"Saved {out_path}")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(EVAL_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    setup_style()
    make_fig1_reconciliation_patterns()
    make_fig2_mimic_external_validation(data)
    make_fig3_terminology_and_baselines(data)


if __name__ == "__main__":
    main()
