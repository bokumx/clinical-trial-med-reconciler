"""
Automated unit tests for ConMed-Reconciler AI deterministic clinical engine & NLP bundle.
"""

import json
import os
import sys
import unittest

_ML_DIR = os.path.dirname(os.path.abspath(__file__))
_REPO_ROOT = os.path.dirname(_ML_DIR)
_MIMIC_DIR = os.path.join(_REPO_ROOT, "experiments", "mimic_optional")
sys.path.insert(0, _ML_DIR)
if os.path.isdir(_MIMIC_DIR):
    sys.path.insert(0, _MIMIC_DIR)

from drug_dictionary import parse_dose, parse_frequency, standardize_drug
from reconciliation_engine import reconcile_orders

try:
    from train_small_nlp_model import predict_from_bundle, scrub_negated_clauses
except ImportError:  # pragma: no cover - allows zero-dep stdlib test runs without numpy/sklearn
    predict_from_bundle = None
    scrub_negated_clauses = None


class TestConMedReconciler(unittest.TestCase):
    def test_drug_standardization_preserves_cmtrt(self):
        res1 = standardize_drug("Panadol 500mg Tab")
        res2 = standardize_drug("Scanol 500mg Tab")
        res3 = standardize_drug("普拿疼 500mg")
        self.assertEqual(res1["cmtrt"], "Panadol 500mg Tab")
        self.assertEqual(res1["cmdecod"], "ACETAMINOPHEN")
        self.assertEqual(res2["cmdecod"], "ACETAMINOPHEN")
        self.assertEqual(res3["cmdecod"], "ACETAMINOPHEN")
        self.assertEqual(res1["atc_code"], "N02BE01")

    def test_no_cross_class_substring_miscoding(self):
        """Regression guard for MIMIC-IV / clinical trial safety miscoding bugs."""
        self.assertNotEqual(standardize_drug("Levetiracetam 500mg")["cmdecod"], "ACETAMINOPHEN")
        self.assertNotEqual(standardize_drug("Calcium Acetate 667mg")["cmdecod"], "ACETAMINOPHEN")
        self.assertNotEqual(standardize_drug("Octreotide Acetate")["cmdecod"], "ACETAMINOPHEN")
        self.assertNotEqual(standardize_drug("Atovaquone Suspension")["cmdecod"], "ATORVASTATIN")
        self.assertNotEqual(standardize_drug("Ketoconazole 200mg")["cmdecod"], "KETOROLAC")
        self.assertNotEqual(standardize_drug("Palonosetron 0.25mg IV")["cmdecod"], "ONDANSETRON")
        self.assertNotEqual(standardize_drug("Penicillin G Potassium IV")["cmdecod"], "PENICILLIN V")
        self.assertNotEqual(standardize_drug("脂脈優 5/10mg")["cmdecod"], "ROSUVASTATIN")
        self.assertNotEqual(standardize_drug("好悅您 50/12.5mg")["cmdecod"], "LOSARTAN")
        self.assertNotEqual(standardize_drug("Percocet 5/325mg")["cmdecod"], "OXYCODONE")
        self.assertEqual(standardize_drug("Methylprednisolone Sodium Succ")["atc_code"], "H02AB04")
        self.assertTrue(standardize_drug("0.9% Sodium Chloride")["is_non_conmed"])

    def test_dose_and_frequency_edge_cases(self):
        self.assertEqual(parse_dose("1,000 mg"), (1000.0, "mg"))
        self.assertEqual(parse_dose(".5 mg"), (0.5, "mg"))
        self.assertEqual(parse_dose("5-10 mg"), (10.0, "mg"))
        self.assertEqual(parse_dose("500/125 mg"), (500.0, "mg"))
        self.assertEqual(parse_dose("50 mcg"), (0.05, "mg"))
        self.assertEqual(parse_dose("1 g"), (1000.0, "mg"))
        self.assertEqual(parse_frequency("Q2H")["daily_multiplier"], 12.0)
        self.assertEqual(parse_frequency("Q48H")["daily_multiplier"], 0.5)
        self.assertEqual(parse_frequency("Q4-6H PRN")["is_prn"], True)
        self.assertEqual(parse_frequency("ASDIR")["base_code"], "UNKNOWN")
        self.assertIsNone(parse_frequency("ASDIR")["daily_multiplier"])

    def test_er_to_ward_cross_brand_duplicate(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Panadol 500mg Tab", "dose": "500 mg",
                "frequency": "QID", "route": "PO", "start_date": "2026-03-14",
                "days_supply": 3, "care_setting": "ER",
            },
            {
                "order_id": "O2", "drug_name_raw": "Scanol 500mg Tab", "dose": "500 mg",
                "frequency": "QID", "route": "PO", "start_date": "2026-03-15",
                "days_supply": 5, "care_setting": "WARD",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-03-01")
        self.assertEqual(len(res["anomalies"]), 1)
        anm = res["anomalies"][0]
        self.assertEqual(anm["type"], "ER_TO_WARD_DUPLICATE")
        self.assertTrue(anm["cross_brand_caught"])
        self.assertEqual(anm["overlap_days"], 2)
        edc = res["edc_proposals"][0]
        self.assertEqual(edc["cmtrt"], "Panadol 500mg Tab")
        self.assertIn("Scanol 500mg Tab", edc["source_cmtrt_list"])
        self.assertEqual(edc["cmdecod"], "ACETAMINOPHEN")

    def test_icu_transfer_and_no_inpatient_carryover(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Concor 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-03-10",
                "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Ward 6C",
            },
            {
                "order_id": "O2", "drug_name_raw": "Bisoprolol 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-03-12",
                "days_supply": 5, "care_setting": "ICU", "prescriber_dept": "CCU",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-03-01")
        self.assertEqual(res["anomalies"][0]["type"], "ER_TO_WARD_DUPLICATE")
        self.assertEqual(res["edc_proposals"][0]["cmendtc"], "2026-03-16")
        self.assertEqual(res["edc_proposals"][0]["leftover_days"], 0)

    def test_route_change_triggers_titration_not_duplicate(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Cravit 500mg Inj", "dose": "500 mg",
                "frequency": "QD", "route": "IV", "start_date": "2026-03-10",
                "days_supply": 5, "care_setting": "ER",
            },
            {
                "order_id": "O2", "drug_name_raw": "Cravit 500mg Tab", "dose": "500 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-03-12",
                "days_supply": 5, "care_setting": "WARD",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-03-01")
        self.assertEqual(res["anomalies"][0]["type"], "DOSE_TITRATION")
        self.assertEqual(len(res["edc_proposals"]), 2)
        self.assertEqual(res["edc_proposals"][0]["cmroute"], "IV")
        self.assertEqual(res["edc_proposals"][1]["cmroute"], "PO")

    def test_prn_does_not_shadow_scheduled_refill(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-01-01",
                "days_supply": 28, "care_setting": "OPD",
            },
            {
                "order_id": "O2", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "PRN", "route": "PO", "start_date": "2026-01-05",
                "days_supply": 3, "care_setting": "OPD",
            },
            {
                "order_id": "O3", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-01-20",
                "days_supply": 28, "care_setting": "OPD",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-01-10")
        types = [a["type"] for a in res["anomalies"]]
        self.assertIn("EARLY_REFILL_LEFTOVER", types)

    def test_multi_refill_net_leftover_no_double_counting(self):
        orders = [
            {"order_id": "O1", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-01-01", "days_supply": 28, "care_setting": "OPD"},
            {"order_id": "O2", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-01-20", "days_supply": 28, "care_setting": "OPD"},
            {"order_id": "O3", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-02-05", "days_supply": 28, "care_setting": "OPD"},
        ]
        res = reconcile_orders(orders, trial_day1="2026-01-15")
        # Total supply = 84d; nominal span Jan 1 .. Mar 4 = 63d -> exact net stockpiled = 21d (NOT 9+21=30d!)
        self.assertEqual(res["edc_proposals"][0]["leftover_days"], 21)
        self.assertEqual(res["edc_proposals"][0]["cmendtc"], "2026-03-25")

    def test_early_refill_leftover_carryover(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-02-01",
                "days_supply": 28, "care_setting": "OPD",
            },
            {
                "order_id": "O2", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-02-22",
                "days_supply": 28, "care_setting": "OPD",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-02-15", carryover_mode="carryover")
        self.assertEqual(len(res["anomalies"]), 1)
        anm = res["anomalies"][0]
        self.assertEqual(anm["type"], "EARLY_REFILL_LEFTOVER")
        self.assertEqual(anm["leftover_days"], 7)
        # 2026 is not a leap year: Feb has 28 days. 28 + 28 = 56 days starting Feb 1 -> Mar 28.
        self.assertEqual(anm["carryover_end_date"], "2026-03-28")
        self.assertEqual(res["edc_proposals"][0]["cmendtc"], "2026-03-28")

    def test_dose_titration_auto_splits_edc_dates(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-02-25",
                "days_supply": 28, "care_setting": "OPD",
            },
            {
                "order_id": "O2", "drug_name_raw": "Norvasc 10mg Tab", "dose": "10 mg",
                "frequency": "QD", "route": "PO", "start_date": "2026-03-11",
                "days_supply": 28, "care_setting": "OPD",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-03-01")
        self.assertEqual(len(res["anomalies"]), 1)
        self.assertEqual(res["anomalies"][0]["type"], "DOSE_TITRATION")
        self.assertEqual(len(res["edc_proposals"]), 2)
        self.assertEqual(res["edc_proposals"][0]["cmendtc"], "2026-03-10")
        self.assertEqual(res["edc_proposals"][1]["cmstdtc"], "2026-03-11")

    def test_prn_stat_not_counted_as_leftover(self):
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Keto 30mg/mL Inj", "dose": "30 mg",
                "frequency": "STAT", "route": "IV", "start_date": "2026-03-12",
                "days_supply": 1, "care_setting": "ER",
            },
            {
                "order_id": "O2", "drug_name_raw": "Ketorolac 10mg Tab", "dose": "10 mg",
                "frequency": "TID", "route": "PO", "start_date": "2026-03-12",
                "days_supply": 3, "care_setting": "ER",
            },
        ]
        res = reconcile_orders(orders, trial_day1="2026-03-10")
        self.assertEqual(len(res["anomalies"]), 1)
        self.assertEqual(res["anomalies"][0]["type"], "PRN_STAT_CONTEXTUAL")
        self.assertEqual(res["anomalies"][0]["leftover_days"], 0)
        self.assertEqual(len(res["edc_proposals"]), 2)

    def test_exported_nlp_model_inference(self):
        if predict_from_bundle is None:
            self.skipTest("Optional NLP dependencies (numpy/scikit-learn) not installed.")
        root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        weights_path = os.path.join(root_dir, "web", "src", "data", "nlpModelWeights.json")
        if not os.path.exists(weights_path):
            self.skipTest("Run train_small_nlp_model.py first.")
        with open(weights_path, "r", encoding="utf-8") as f:
            bundle = json.load(f)

        out_ae = predict_from_bundle(
            bundle,
            "輸注試驗藥物後手臂出現紅疹搔癢（AE Grade 1），開立 Cetirizine 止癢。",
            prior_to_trial_day1=False,
        )
        self.assertEqual(out_ae["indication"], "Allergic Reaction / Skin Rash")
        self.assertEqual(out_ae["linkage"], "AE")

        out_mh = predict_from_bundle(
            bundle,
            "既往高血壓病史多年，病人提早 7 天回診續領 Norvasc 慢箋。",
            prior_to_trial_day1=True,
        )
        self.assertEqual(out_mh["indication"], "Hypertension")
        self.assertEqual(out_mh["linkage"], "MH")

    def test_mimic_patient_group_split_zero_leakage(self):
        try:
            import pandas as pd
            from mimic_iv_adapter import split_mimic_patient_group
        except ImportError:
            self.skipTest("Optional MIMIC-IV adapter / pandas dependency not installed.")

        rows = []
        for subj in range(10001, 10041):
            for rx in range(3):
                rows.append({"subject_id": subj, "hadm_id": subj * 10 + rx, "drug": "Acetaminophen"})
        df = pd.DataFrame(rows)
        tr, va, te, stats = split_mimic_patient_group(df, seed=42)
        self.assertEqual(stats["overlap_subjects"], 0)
        self.assertEqual(stats["train_subjects"] + stats["val_subjects"] + stats["test_subjects"], 40)
        self.assertGreater(len(tr), 0)
        self.assertGreater(len(va), 0)
        self.assertGreater(len(te), 0)

    def test_mimic_temporal_split_zero_leakage(self):
        try:
            import pandas as pd
            from mimic_iv_adapter import split_mimic_temporal
        except ImportError:
            self.skipTest("Optional MIMIC-IV adapter / pandas dependency not installed.")

        patients = pd.DataFrame([
            {"subject_id": 1, "anchor_year_group": "2008 - 2010"},
            {"subject_id": 2, "anchor_year_group": "2014 - 2016"},
            {"subject_id": 3, "anchor_year_group": "2017 - 2019"},
            {"subject_id": 4, "anchor_year_group": "2020 - 2022"},
        ])
        prescriptions = pd.DataFrame([
            {"subject_id": 1, "drug": "Amlodipine"},
            {"subject_id": 1, "drug": "Metformin"},
            {"subject_id": 2, "drug": "Lipitor"},
            {"subject_id": 3, "drug": "Panadol"},
            {"subject_id": 4, "drug": "Augmentin"},
        ])
        tr, va, te, stats = split_mimic_temporal(prescriptions, patients)
        self.assertEqual(stats["overlap_subjects"], 0)
        self.assertEqual(set(tr["subject_id"]), {1, 2})
        self.assertEqual(set(va["subject_id"]), {3})
        self.assertEqual(set(te["subject_id"]), {4})

    def test_iv_admixture_with_saline_not_deleted(self):
        """P0 Regression Guard: IV drugs diluted in 0.9% Sodium Chloride MUST NOT be deleted as non-ConMed."""
        vanc = standardize_drug("Vancomycin 1g in 0.9% Sodium Chloride 200 mL IVPB")
        self.assertEqual(vanc["cmdecod"], "VANCOMYCIN")
        self.assertFalse(vanc["is_non_conmed"])

        kcl = standardize_drug("Potassium Chloride 20 mEq in 0.9% Sodium Chloride 1000 mL")
        self.assertEqual(kcl["cmdecod"], "POTASSIUM CHLORIDE")
        self.assertFalse(kcl["is_non_conmed"])

        mero = standardize_drug("Meropenem 1g in 0.9% Sodium Chloride 100 mL")
        self.assertFalse(mero["is_non_conmed"])
        self.assertEqual(mero["atc_code"], "UNMAPPED")

        flush = standardize_drug("0.9% Normal Saline Flush 10 mL")
        self.assertTrue(flush["is_non_conmed"])

    def test_keto_cream_and_combos_and_ophthalmic_steroid(self):
        """P0 Regression Guard: prevent keto->KETOROLAC, preserve combo ingredients, route ophthalmic steroid."""
        self.assertNotEqual(standardize_drug("Keto cream 2%")["cmdecod"], "KETOROLAC")
        self.assertEqual(standardize_drug("Oxycodone/Acetaminophen 5/325mg")["cmdecod"], "OXYCODONE / ACETAMINOPHEN")
        self.assertEqual(standardize_drug("Exforge 5/80mg Tab")["cmdecod"], "AMLODIPINE / VALSARTAN")
        self.assertFalse(standardize_drug("Losartan/HCTZ 50/12.5mg")["is_mapped"])
        self.assertFalse(standardize_drug("Sevikar HCT 40/5/12.5mg")["is_mapped"])
        self.assertEqual(standardize_drug("Dexamethasone eye drops 0.1%")["atc_code"], "S01BA01")
        self.assertEqual(standardize_drug("Ketoconazole 200mg Tab")["cmdecod"], "KETOCONAZOLE")

    def test_x1_freq_and_half_tablet_dose_safety(self):
        """P0 Regression Guard: Q6H X14 DAYS is NOT STAT, AC+HS is QID, 1/2 tab is 0.5 tab."""
        f14 = parse_frequency("Q6H X14 DAYS")
        self.assertFalse(f14["is_stat"])
        self.assertEqual(f14["base_code"], "Q6H")
        f10 = parse_frequency("Q8H X10D")
        self.assertFalse(f10["is_stat"])
        self.assertEqual(f10["base_code"], "Q8H")
        self.assertTrue(parse_frequency("STAT X1")["is_stat"])
        self.assertTrue(parse_frequency("1X")["is_stat"])
        achs = parse_frequency("AC+HS")
        self.assertEqual(achs["base_code"], "QID")
        self.assertAlmostEqual(achs["daily_multiplier"], 4.0)
        self.assertEqual(parse_dose("1/2 tab"), (0.5, "tab"))
        self.assertEqual(parse_dose("1 g/100 mL"), (1000.0, "mg/100ml"))

    def test_negex_negation_scrubber_preserves_contrastive_and_pseudo_negations(self):
        """P0 Regression Guard: NegEx stops at but/但/惟, protects 無效, catches 沒有/denied."""
        if scrub_negated_clauses is None:
            self.skipTest("Optional NLP dependencies (numpy/scikit-learn) not installed.")

        s1 = scrub_negated_clauses("Patient denies fever but has severe hypertension BP 180/110 requiring Amlodipine.")
        self.assertIn("hypertension", s1.lower())
        self.assertNotIn("fever", s1.lower())

        s2 = scrub_negated_clauses("病患無胸痛但出現嚴重發燒 39.2 度併畏寒，給予普拿疼。")
        self.assertIn("發燒", s2)
        self.assertNotIn("胸痛", s2)

        s3 = scrub_negated_clauses("無效控制之高血壓，收縮壓 175 mmHg。")
        self.assertIn("高血壓", s3)

        s4 = scrub_negated_clauses("沒有高血壓也沒有發燒。")
        self.assertNotIn("高血壓", s4)
        self.assertNotIn("發燒", s4)

    def test_blank_route_and_opd_ward_no_carryover(self):
        """P0 Regression Guard: empty route stays '', OPD->WARD never triggers outpatient carry-over."""
        orders = [
            {
                "order_id": "O1", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg",
                "frequency": "QD", "route": "", "start_date": "2026-03-01",
                "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD",
            },
            {
                "order_id": "O2", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg",
                "frequency": "QD", "route": "", "start_date": "2026-03-10",
                "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Med Ward 5A",
            },
        ]
        res = reconcile_orders(orders, carryover_mode="carryover")
        self.assertEqual(res["normalized_orders"][0]["route"], "")
        self.assertEqual(res["anomalies"][0]["type"], "DUPLICATE_ORDER")
        self.assertEqual(res["edc_proposals"][0]["leftover_days"], 0)

    def test_solo_hctz_not_blocked_and_combos_caught(self):
        """Round 3 P0 Guard: Solo HCTZ/Hydrochlorothiazide maps cleanly; combos stay UNMAPPED."""
        for solo in ["Hydrochlorothiazide 25mg Tab", "HCTZ 12.5mg Tab", "Dichlotride 25mg"]:
            r = standardize_drug(solo)
            self.assertTrue(r["is_mapped"], f"Expected solo thiazide to map: {solo}")
            self.assertEqual(r["cmdecod"], "HYDROCHLOROTHIAZIDE")
            self.assertEqual(r["atc_code"], "C03AA03")

        # Mapped fixed-dose combo with dose-in-middle
        oxy = standardize_drug("Oxycodone 5mg / Acetaminophen 325mg")
        self.assertTrue(oxy["is_mapped"])
        self.assertEqual(oxy["cmdecod"], "OXYCODONE / ACETAMINOPHEN")
        self.assertEqual(oxy["atc_code"], "N02AJ17")

        # Unmapped combos (slash, hyphen, Taiwan brand, Ticarcillin/Clavulanate) MUST NOT map to single component
        for combo in [
            "Losartan/HCTZ 50/12.5mg",
            "Cozaar Plus 50/12.5mg",
            "Acetaminophen-Hydrocodone 325-5mg",
            "Fluticasone-Salmeterol 250/50",
            "Ticarcillin/Clavulanate 3.1g IV",
            "Ticarcillin-Clavulanate 3.1g IV",
            "可得安穩 160/12.5mg",
            "維妥力 10/20mg",
        ]:
            r = standardize_drug(combo)
            self.assertFalse(r["is_mapped"], f"Unmapped combo falsely mapped: {combo} -> {r}")
            self.assertEqual(r["atc_code"], "UNMAPPED")

    def test_round3_drug_safety_asa_route_and_resuscitation_fluids(self):
        """Round 3 P0 Guard: 5-ASA != Aspirin; route-aware Dexamethasone/Ketoconazole; >=500mL fluids retained."""
        five_asa = standardize_drug("5-ASA 500mg Tab")
        self.assertNotEqual(five_asa["cmdecod"], "ASPIRIN")
        self.assertEqual(five_asa["atc_code"], "UNMAPPED")
        self.assertEqual(standardize_drug("ASA 100mg Tab")["cmdecod"], "ASPIRIN")

        # Route-aware Dexamethasone & Ketoconazole
        self.assertEqual(standardize_drug("Dexamethasone Oral Drops 0.5mg/mL")["atc_code"], "H02AB02")
        self.assertEqual(standardize_drug("Dexamethasone 0.1% Susp", route="OPHTH")["atc_code"], "S01BA01")
        self.assertEqual(standardize_drug("Ketoconazole 2% Shampoo")["atc_code"], "D01AC08")
        self.assertEqual(standardize_drug("Ketoconazole 200mg Tab")["atc_code"], "J02AB02")

        # Flush/small diluent excluded vs large-volume resuscitation fluid preserved
        self.assertTrue(standardize_drug("0.9% Sodium Chloride Flush (10 mL)")["is_non_conmed"])
        self.assertTrue(standardize_drug("0.9% Normal Saline 100mL Diluent")["is_non_conmed"])
        self.assertFalse(standardize_drug("0.9% Sodium Chloride 1000 mL IV")["is_non_conmed"])
        self.assertFalse(standardize_drug("0.9% Normal Saline 500 mL")["is_non_conmed"])

    def test_round3_dose_and_frequency_regressions(self):
        """Round 3 P0 Guard: Unicode µ/μ, CJK/# fractions, 'to'/tilde ranges, ONCE DAILY, STAT THEN Q8H, OD Q4H."""
        self.assertEqual(parse_dose("1/2 顆")[0], 0.5)
        self.assertEqual(parse_dose("1/2 tablets"), (0.5, "tab"))
        self.assertEqual(parse_dose("1/2 #")[0], 0.5)
        self.assertEqual(parse_dose("50 \u00b5g"), (0.05, "mg"))
        self.assertEqual(parse_dose("50 \u03bcg"), (0.05, "mg"))
        self.assertEqual(parse_dose("5 to 10 mg"), (10.0, "mg"))
        self.assertEqual(parse_dose("5～10 mg"), (10.0, "mg"))
        self.assertEqual(parse_dose("875 mg/125 mg"), (875.0, "mg"))

        od = parse_frequency("ONCE DAILY")
        self.assertEqual(od["base_code"], "QD")
        self.assertFalse(od["is_stat"])
        self.assertAlmostEqual(od["daily_multiplier"], 1.0)

        ow = parse_frequency("ONCE WEEKLY")
        self.assertEqual(ow["base_code"], "QW")
        self.assertFalse(ow["is_stat"])

        td = parse_frequency("TWICE DAILY")
        self.assertEqual(td["base_code"], "BID")
        self.assertFalse(td["is_stat"])
        self.assertAlmostEqual(td["daily_multiplier"], 2.0)

        stq8 = parse_frequency("STAT THEN Q8H")
        self.assertEqual(stq8["base_code"], "Q8H")
        self.assertFalse(stq8["is_stat"])
        self.assertAlmostEqual(stq8["daily_multiplier"], 3.0)

        eye_q4 = parse_frequency("1 DROP OD Q4H")
        self.assertEqual(eye_q4["base_code"], "Q4H")
        self.assertAlmostEqual(eye_q4["daily_multiplier"], 6.0)

        qidac = parse_frequency("QIDAC")
        self.assertEqual(qidac["base_code"], "QID")
        self.assertAlmostEqual(qidac["daily_multiplier"], 4.0)

    def test_round3_reconciliation_engine_edge_cases(self):
        """Round 3 P0/P1 Guard: 0-day OPD continuous merge, Rule 3 bridge tail, Rule 5 MPR, NaN/Inf, cross-unit."""
        # 1. 0-day gap continuous OPD refill merges cleanly with 0 anomalies
        res_cont = reconcile_orders([
            {"order_id": "L1", "drug_name_raw": "Lipitor 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO", "start_date": "2026-02-05", "days_supply": 28, "care_setting": "OPD"},
            {"order_id": "L2", "drug_name_raw": "Lipitor 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO", "start_date": "2026-03-05", "days_supply": 28, "care_setting": "OPD"},
        ], trial_day1="2026-03-01")
        self.assertEqual(len(res_cont["anomalies"]), 0)
        self.assertEqual(len(res_cont["edc_proposals"]), 1)
        self.assertEqual(res_cont["edc_proposals"][0]["cmstdtc"], "2026-02-05")
        self.assertEqual(res_cont["edc_proposals"][0]["cmendtc"], "2026-04-01")

        # 2. Rule 3 short <=3d inpatient IV bridge inside Day 1-10 PO preserves resuming tail Day 4-10
        res_bridge = reconcile_orders([
            {"order_id": "P1", "drug_name_raw": "Pantoprazole 40mg Tab", "dose": "40 mg", "frequency": "QD", "route": "PO", "start_date": "2026-03-01", "days_supply": 10, "care_setting": "WARD"},
            {"order_id": "P2", "drug_name_raw": "Pantoprazole 40mg Inj", "dose": "40 mg", "frequency": "QD", "route": "IV", "start_date": "2026-03-03", "days_supply": 1, "care_setting": "WARD"},
        ], trial_day1="2026-03-01")
        self.assertEqual(len(res_bridge["edc_proposals"]), 3)
        self.assertEqual((res_bridge["edc_proposals"][0]["cmstdtc"], res_bridge["edc_proposals"][0]["cmendtc"], res_bridge["edc_proposals"][0]["cmroute"]), ("2026-03-01", "2026-03-02", "PO"))
        self.assertEqual((res_bridge["edc_proposals"][1]["cmstdtc"], res_bridge["edc_proposals"][1]["cmendtc"], res_bridge["edc_proposals"][1]["cmroute"]), ("2026-03-03", "2026-03-03", "IV"))
        self.assertEqual((res_bridge["edc_proposals"][2]["cmstdtc"], res_bridge["edc_proposals"][2]["cmendtc"], res_bridge["edc_proposals"][2]["cmroute"]), ("2026-03-04", "2026-03-10", "PO"))

        # 3. Rule 5 contained shorter refill computes exact union MPR & stockpiled days
        res_mpr = reconcile_orders([
            {"order_id": "M1", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-01-01", "days_supply": 28, "care_setting": "OPD"},
            {"order_id": "M2", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-01-15", "days_supply": 7, "care_setting": "OPD"},
        ], carryover_mode="carryover")
        self.assertEqual(res_mpr["anomalies"][0]["type"], "EARLY_REFILL_LEFTOVER")
        self.assertEqual(res_mpr["anomalies"][0]["leftover_days"], 7)
        self.assertAlmostEqual(res_mpr["anomalies"][0]["mpr"], 1.25)
        self.assertEqual(res_mpr["edc_proposals"][0]["cmendtc"], "2026-02-04")

        # 4. Non-finite days_supply and cross-unit comparison safety
        res_safe = reconcile_orders([
            {"order_id": "S1", "drug_name_raw": "Norvasc 5mg", "dose": "5 mg", "frequency": "QD", "route": "PO", "start_date": "2026-03-01", "days_supply": float("inf"), "care_setting": "OPD"},
            {"order_id": "S2", "drug_name_raw": "Norvasc 5mg", "dose": "1 tab", "frequency": "Q24H", "route": "PO", "start_date": "2026-03-01", "days_supply": float("nan"), "care_setting": "OPD"},
        ])
        self.assertEqual(len(res_safe["edc_proposals"]), 1)
        self.assertNotEqual(res_safe["anomalies"][0]["type"], "DOSE_TITRATION")

    def test_round3_negex_v2_comprehensive(self):
        """Round 3 P0 Guard: English ROS list, non-febrile/afebrile, Fever (-), Chinese comma/BP/pseudo-negation."""
        if scrub_negated_clauses is None:
            self.skipTest("Optional NLP dependencies (numpy/scikit-learn) not installed.")

        s_non = scrub_negated_clauses("Patient is non-febrile and afebrile on exam.")
        self.assertNotIn("febrile", s_non.lower())

        s_ros = scrub_negated_clauses("Denies fever, nausea, vomiting, or rash. Presents with severe hypertension.")
        for neg_word in ["fever", "nausea", "vomiting", "rash"]:
            self.assertNotIn(neg_word, s_ros.lower())
        self.assertIn("hypertension", s_ros.lower())

        s_paren = scrub_negated_clauses("Fever (-), Rash (-); active UTI requiring antibiotic.")
        self.assertNotIn("fever", s_paren.lower())
        self.assertNotIn("rash", s_paren.lower())
        self.assertIn("uti", s_paren.lower())

        s_zh1 = scrub_negated_clauses("無發燒, 高血壓170/95給予降壓藥")
        self.assertNotIn("發燒", s_zh1)
        self.assertIn("高血壓", s_zh1)

        s_zh2 = scrub_negated_clauses("無胸痛 BP 180/110 調升劑量")
        self.assertNotIn("胸痛", s_zh2)
        self.assertIn("180/110", s_zh2)

        s_zh3 = scrub_negated_clauses("病患住院無法入睡，開立安眠藥。")
        self.assertIn("無法入睡", s_zh3)


if __name__ == "__main__":
    unittest.main()
