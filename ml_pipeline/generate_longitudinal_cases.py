"""
Multi-Source Longitudinal Hospitalization EHR Case Generator (Zero Label Leakage).

Constructs realistic multi-week clinical trial patient journeys spanning 6 authentic EHR tables
(mirroring Taiwan medical center HIS & MIMIC-IV v3.1 structure):
  1. raw_orders      (CPOE messy unsorted medication orders: 18-22 orders mixing IP, flushes, MH, AE, Prophylaxis, PRN)
  2. adt_transfers   (Admission / Discharge / Bed-Transfer timestamps — ER -> Ward 5A -> Ward 8B -> Discharge)
  3. emar_records    (Bedside eMAR actual administration spans & discontinuation timestamps)
  4. diagnoses_icd10 (Structured Problem List with onset dates: chronic baseline vs. acute post-Day 1 events)
  5. labs_vitals     (Abnormal Vitals & Labs corroborating dose titrations & new-onset AE treatments)
  6. clinical_notes  (Objective SOAP notes — ZERO label-leaking explanations like 'forgot to stop upon transfer')
"""

import json
import os
from typing import Dict, List


def build_longitudinal_cases() -> List[Dict]:
    case_a = {
        "id": "longitudinal-onco-60d",
        "title_zh": "模擬病歷 A：腫瘤試驗受試者（60 天跨門急住・22 筆醫囑）",
        "title_en": "Simulated Case A: Oncology Trial Subject (60-Day Span · 7-Day Stay · 22 Raw Orders)",
        "subtitle_zh": "含慢箋提早領藥、試驗用藥與沖管液排除、血壓升高調藥、急診收治轉床腫瘤病房、住院低血鉀與藥物皮疹、出院帶藥重疊（整合藥局調劑／ADT／eMAR／檢驗／處置／過敏史交叉佐證）",
        "subtitle_en": "22 raw orders spanning chronic early refills, IP/flush exclusions, BP-triggered titration, ER→Ward 5A→Ward 8B bed transfer, inpatient hypokalemia & rash, and discharge overlap—cross-verified via Pharmacy Dispense, ADT, eMAR, Labs, Procedures, and Allergies",
        "patient_code": "SUBJ-ONCO-0104",
        "demographics_zh": "62 歲男性 · 第三期肺癌免疫標靶臨床試驗（Trial Day 1 = 2026-03-01）",
        "demographics_en": "62yo Male · Phase III Oncology Trial (Trial Day 1 = 2026-03-01)",
        "clinical_course_zh": (
            "【既往病史】第三期肺癌（試驗收案疾病）、高血壓（2020起）、第二型糖尿病（2021起）、高血脂（2022起）；2/26 因出國提前 7 天續領慢箋。\n"
            "【試驗期與本次住院原因】3/01 施打試驗藥物（含前處置）；3/10 血壓升至 168/98 調藥；3/14 因急性泌尿道感染併發燒（38.8°C）由急診收治 5A 轉 8B 腫瘤病房，住院中併發低血鉀（3/16）與藥物皮疹（3/17），3/21 出院帶藥 3 天。"
        ),
        "clinical_course_en": (
            "Past Medical History: Stage III NSCLC (Index Disease), HTN (2020), T2DM (2021), hyperlipidemia (2022); early refill 7d prior to travel on Feb 26.\n"
            "Trial Course & Current Admission: Mar 1 Day 1 IP infusion (+ pre-med); Mar 10 BP 168/98 uptitration; Mar 14 ER→Ward 5A→8B admission for febrile UTI (38.8°C), complicated by hypokalemia (Mar 16) and drug rash (Mar 17); discharged Mar 21 with 3d oral antibiotics."
        ),
        "trial_day1": "2026-03-01",
        "protocol_config": {
            "protocol_id": "ONCO-PHASE3-2026",
            "study_drug_keywords": ["IP-2026", "Study Drug"],
            "premed_ingredients": ["ONDANSETRON", "DIPHENHYDRAMINE", "DEXAMETHASONE"],
            "require_same_day_as_ip": True,
            "ctcae_version": "NCI-CTCAE v5.0",
            "exclude_index_disease_therapy": True,
            "ctcae_min_ae_grade": 2,
        },
        "adt_transfers": [
            {"event_id": "ADT-01", "event_type": "OPD_VISIT", "care_unit": "Cardiology OPD", "in_time": "2026-02-05 09:20", "out_time": "2026-02-05 10:15"},
            {"event_id": "ADT-02", "event_type": "INFUSION_DAY1", "care_unit": "Trial Infusion Center", "in_time": "2026-03-01 08:00", "out_time": "2026-03-01 13:30"},
            {"event_id": "ADT-03", "event_type": "OPD_VISIT", "care_unit": "Cardiology OPD", "in_time": "2026-02-26 10:05", "out_time": "2026-02-26 10:40"},
            {"event_id": "ADT-04", "event_type": "OPD_VISIT", "care_unit": "Trial Clinic", "in_time": "2026-03-10 14:10", "out_time": "2026-03-10 15:00"},
            {"event_id": "ADT-05", "event_type": "ER_ADMIT", "care_unit": "Emergency Department", "in_time": "2026-03-14 21:15", "out_time": "2026-03-15 02:30"},
            {"event_id": "ADT-06", "event_type": "INPATIENT_ADMIT", "care_unit": "General Med Ward 5A", "in_time": "2026-03-15 02:30", "out_time": "2026-03-15 10:15"},
            {"event_id": "ADT-07", "event_type": "BED_TRANSFER", "care_unit": "Oncology Ward 8B", "in_time": "2026-03-15 10:15", "out_time": "2026-03-21 14:00"},
            {"event_id": "ADT-08", "event_type": "DISCHARGE", "care_unit": "Oncology Ward 8B", "in_time": "2026-03-21 14:00", "out_time": "2026-03-21 14:00"},
        ],
        "diagnoses_icd10": [
            {"icd10": "C34.90", "description": "Malignant neoplasm of bronchus/lung (Index Trial Disease)", "description_zh": "肺部惡性腫瘤（本臨床試驗收案疾病）", "onset_date": "2025-11-10", "status": "INDEX_DISEASE"},
            {"icd10": "I10", "description": "Essential (primary) hypertension", "description_zh": "原發性高血壓", "onset_date": "2020-04-12", "status": "CHRONIC_MH"},
            {"icd10": "E11.9", "description": "Type 2 diabetes mellitus without complications", "description_zh": "第二型糖尿病", "onset_date": "2019-08-20", "status": "CHRONIC_MH"},
            {"icd10": "E78.5", "description": "Hyperlipidemia, unspecified", "description_zh": "高血脂症", "onset_date": "2021-01-15", "status": "CHRONIC_MH"},
            {"icd10": "N39.0", "description": "Urinary tract infection, site not specified", "description_zh": "急性泌尿道感染（住院主診斷）", "onset_date": "2026-03-14", "status": "NEW_AE"},
            {"icd10": "E87.6", "description": "Hypokalemia", "description_zh": "低血鉀症（住院期間檢驗發現）", "onset_date": "2026-03-16", "status": "NEW_AE"},
            {"icd10": "L27.0", "description": "Generalized skin eruption due to drugs and medicaments", "description_zh": "藥物相關皮膚紅疹搔癢", "onset_date": "2026-03-17", "status": "NEW_AE"},
        ],
        "labs_vitals": [
            {"date": "2026-03-10", "item": "Blood Pressure (SBP/DBP)", "value": "168/98 mmHg", "flag": "HIGH", "linked_drugs": ["AMLODIPINE"]},
            {"date": "2026-03-14", "item": "Body Temperature", "value": "38.8 °C", "flag": "HIGH", "linked_drugs": ["ACETAMINOPHEN", "AMOXICILLIN / CLAVULANIC ACID"]},
            {"date": "2026-03-14", "item": "WBC / Urine WBC", "value": "13.8 K/uL · >100/HPF", "flag": "HIGH", "linked_drugs": ["AMOXICILLIN / CLAVULANIC ACID"]},
            {"date": "2026-03-16", "item": "Serum Potassium (K+)", "value": "3.1 mEq/L", "flag": "LOW", "linked_drugs": ["POTASSIUM CHLORIDE"]},
            {"date": "2026-03-20", "item": "Body Temperature / WBC", "value": "36.7 °C · 7.4 K/uL", "flag": "NORMAL", "linked_drugs": ["AMOXICILLIN / CLAVULANIC ACID"]},
        ],
        "emar_records": [
            {"order_id": "ORD-07", "first_admin": "2026-03-14 21:45", "last_admin": "2026-03-15 06:00", "doses_given": 2, "status": "STOPPED_AFTER_TRANSFER", "note_zh": "3/15 10:15 轉入 8B 病房後未再給藥"},
            {"order_id": "ORD-14", "first_admin": "2026-03-15 12:00", "last_admin": "2026-03-19 22:00", "doses_given": 18, "status": "COMPLETED", "note_zh": "8B 病房常規 MAR 持續給藥"},
            {"order_id": "ORD-11", "first_admin": "2026-03-15 03:00", "last_admin": "2026-03-15 09:00", "doses_given": 1, "status": "STOPPED_AFTER_TRANSFER", "note_zh": "5A 病房僅給 1 劑，轉入 8B 後改由 ORD-15 給藥"},
            {"order_id": "ORD-15", "first_admin": "2026-03-15 18:00", "last_admin": "2026-03-21 09:00", "doses_given": 12, "status": "DISCHARGED", "note_zh": "住院期間持續給藥至 3/21 出院日上午"},
            {"order_id": "ORD-18", "first_admin": "2026-03-16 18:00", "last_admin": "2026-03-19 18:00", "doses_given": 10, "status": "COMPLETED", "note_zh": "依血鉀追蹤補充後停用"},
            {"order_id": "ORD-19", "first_admin": "2026-03-17 15:00", "last_admin": "2026-03-21 09:00", "doses_given": 5, "status": "DISCHARGED", "note_zh": "住院期間每日給藥"},
        ],
        "dispense_records": [
            {"dispense_id": "DSP-01", "order_id": "ORD-09", "dispense_date": "2026-02-26", "quantity_days": 28, "status": "COMPLETED", "pharmacy_unit": "門診藥局 (OPD Pharmacy)", "note_zh": "慢箋提前 7 天實際領出 28 天量（Norvasc 5mg）"},
            {"dispense_id": "DSP-02", "order_id": "ORD-12", "dispense_date": "2026-02-26", "quantity_days": 28, "status": "COMPLETED", "pharmacy_unit": "門診藥局 (OPD Pharmacy)", "note_zh": "慢箋提前 7 天實際領出 28 天量（Glucophage 500mg）"},
            {"dispense_id": "DSP-03", "order_id": "ORD-07", "dispense_date": "2026-03-14", "quantity_days": 1, "status": "RETURNED_TRANSFER", "pharmacy_unit": "急診／住院藥局 (UDD)", "note_zh": "轉入 8B 後退回未領用之 2 天量（實發 1 天量）"},
            {"dispense_id": "DSP-04", "order_id": "ORD-11", "dispense_date": "2026-03-15", "quantity_days": 1, "status": "RETURNED_TRANSFER", "pharmacy_unit": "住院藥局 (UDD)", "note_zh": "5A 轉 8B 病房退藥 4 天量，未重複發藥"},
            {"dispense_id": "DSP-05", "order_id": "ORD-21", "dispense_date": "2026-03-21", "quantity_days": 3, "status": "COMPLETED", "pharmacy_unit": "出院領藥櫃檯", "note_zh": "出院帶藥實發 Augmentin 3 天份接續療程"},
        ],
        "procedures": [
            {"procedure_id": "PRC-01", "date": "2026-03-01", "code": "3E03305", "description": "IV Infusion of Study Antineoplastic Agent via Port-A", "description_zh": "人工血管試驗用藥靜脈輸注（Cycle 1 Day 1）", "unit": "Trial Infusion Center", "note_zh": "佐證同日 Pre-med 與 N/S 沖管液"},
            {"procedure_id": "PRC-02", "date": "2026-03-14", "code": "87086", "description": "Urine Culture & Renal Bedside Ultrasound", "description_zh": "急診尿液細菌培養與腎臟床邊超音波", "unit": "Emergency Department", "note_zh": "佐證急性泌尿道感染（N39.0）收治住院"},
        ],
        "allergies": [
            {"allergy_id": "ALG-01", "recorded_date": "2019-06-15", "substance": "Iodinated Contrast Media", "reaction": "Mild urticaria", "reaction_zh": "輕度蕁麻疹（既往過敏史）", "severity": "MILD", "status": "ACTIVE"},
            {"allergy_id": "ALG-02", "recorded_date": "2026-03-17", "substance": "Suspected Drug-Induced Eruption", "reaction": "Maculopapular pruritic rash (Grade 2)", "reaction_zh": "全身性斑丘疹伴隨搔癢（住院期新通報）", "severity": "MODERATE", "status": "ACTIVE"},
        ],
        # Intentionally UNSORTED / MESSY raw CPOE dump (22 orders!) just like a real HIS export
        "orders": [
            {"order_id": "ORD-01", "drug_name_raw": "0.9% Normal Saline Flush 10mL", "dose": "10 mL", "frequency": "Q8H", "route": "IV",
             "start_date": "2026-03-15", "days_supply": 7, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-02", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-05", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-03", "drug_name_raw": "Zofran 8mg Inj", "dose": "8 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-01", "days_supply": 1, "care_setting": "OPD", "prescriber_dept": "Trial Infusion Center"},
            {"order_id": "ORD-04", "drug_name_raw": "Glucophage 500mg Tab", "dose": "500 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-02-05", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-05", "drug_name_raw": "IP-2026 Study Drug 200mg IV", "dose": "200 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-01", "days_supply": 1, "care_setting": "OPD", "prescriber_dept": "Trial Infusion Center"},
            {"order_id": "ORD-06", "drug_name_raw": "Lipitor 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-05", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-07", "drug_name_raw": "Panadol 500mg Tab", "dose": "500 mg", "frequency": "QID", "route": "PO",
             "start_date": "2026-03-14", "days_supply": 3, "care_setting": "ER", "prescriber_dept": "Emergency Department"},
            {"order_id": "ORD-08", "drug_name_raw": "Benadryl 25mg Inj", "dose": "25 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-01", "days_supply": 1, "care_setting": "OPD", "prescriber_dept": "Trial Infusion Center"},
            {"order_id": "ORD-09", "drug_name_raw": "Norvasc 5mg Tab", "dose": "5 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-26", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-10", "drug_name_raw": "Decadron 4mg Inj", "dose": "4 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-01", "days_supply": 1, "care_setting": "OPD", "prescriber_dept": "Trial Infusion Center"},
            {"order_id": "ORD-11", "drug_name_raw": "Augmentin 1g Tab", "dose": "1000 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-15", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "General Med Ward 5A"},
            {"order_id": "ORD-12", "drug_name_raw": "Glucophage 500mg Tab", "dose": "500 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-02-26", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-13", "drug_name_raw": "Norvasc 10mg Tab", "dose": "10 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-10", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Trial Clinic"},
            {"order_id": "ORD-14", "drug_name_raw": "Panadol 500mg Tab", "dose": "500 mg", "frequency": "QID", "route": "PO",
             "start_date": "2026-03-15", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-15", "drug_name_raw": "Augmentin 1g Tab", "dose": "1000 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-15", "days_supply": 7, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-16", "drug_name_raw": "Keto 30mg/mL Inj", "dose": "30 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-14", "days_supply": 1, "care_setting": "ER", "prescriber_dept": "Emergency Department"},
            {"order_id": "ORD-17", "drug_name_raw": "Lipitor 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-05", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-18", "drug_name_raw": "Slow-K 600mg Tab", "dose": "600 mg", "frequency": "TID", "route": "PO",
             "start_date": "2026-03-16", "days_supply": 4, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-19", "drug_name_raw": "Zyrtec 10mg Tab", "dose": "10 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-17", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-20", "drug_name_raw": "Ativan 0.5mg Tab", "dose": "0.5 mg", "frequency": "HS PRN", "route": "PO",
             "start_date": "2026-03-16", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Oncology Ward 8B"},
            {"order_id": "ORD-21", "drug_name_raw": "Augmentin 1g Tab", "dose": "1000 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-21", "days_supply": 3, "care_setting": "OPD", "prescriber_dept": "Discharge Rx"},
            {"order_id": "ORD-22", "drug_name_raw": "0.9% Normal Saline 500mL", "dose": "500 mL", "frequency": "QD", "route": "IV",
             "start_date": "2026-03-01", "days_supply": 1, "care_setting": "OPD", "prescriber_dept": "Trial Infusion Center"},
        ],
        # Objective, authentic SOAP notes — ZERO label-leaking statements!
        "clinical_note": (
            "[2026-02-05 Cardiology OPD SOAP]\n"
            "S: Routine f/u for HTN, T2DM, dyslipidemia. No chest pain or dyspnea.\n"
            "O: BP 130/80 mmHg, HR 72. HbA1c 6.8%, LDL 104 mg/dL.\n"
            "A: Essential HTN, T2DM, hyperlipidemia, stable.\n"
            "P: Refill chronic medications x28d.\n\n"
            "[2026-02-26 Cardiology OPD SOAP]\n"
            "S: Patient plans family trip overseas next week; requests refill prior to departure.\n"
            "O: Home BP 126/78 mmHg, good adherence.\n"
            "P: Dispense 28-day refill for HTN & DM.\n\n"
            "[2026-03-01 Trial Infusion Center Note]\n"
            "Cycle 1 Day 1 study drug administration. Standard protocol pre-medication (antiemetic, antihistamine, steroid) given 30 min prior to IP infusion. Tolerated well.\n\n"
            "[2026-03-10 Trial Clinic Visit]\n"
            "S: Mild occipital headache x2 days.\n"
            "O: Clinic BP 168/98 mmHg (repeat 164/96 mmHg).\n"
            "A: Uncontrolled hypertension.\n"
            "P: Escalate antihypertensive therapy to Amlodipine 10mg QD; recheck BP in 1 week.\n\n"
            "[2026-03-14 ER Progress Note]\n"
            "S: Fever with chills since morning, dysuria, mild right flank soreness (VAS 6/10).\n"
            "O: BT 38.8°C, HR 104, WBC 13.8k, U/A pyuria (>100 WBC/HPF).\n"
            "A: Acute urinary tract infection with febrile episode.\n"
            "P: Antipyretic, single-dose IV analgesic for flank pain, empiric oral antibiotic; admit for observation.\n\n"
            "[2026-03-16 ~ 03-17 Ward 8B Daily Progress Note]\n"
            "03-16: Fever subsiding (BT 37.6°C). Morning BMP shows K+ 3.1 mEq/L, likely poor oral intake. Start oral potassium supplementation. Patient also reports difficulty sleeping in ward; add HS PRN anxiolytic.\n"
            "03-17: Maculopapular pruritic rash noticed over forearms and trunk (Grade 1-2, suspected drug eruption). Start oral antihistamine.\n\n"
            "[2026-03-21 Discharge Summary]\n"
            "Afebrile x48h (BT 36.7°C), WBC normalized to 7.4k, K+ 4.0 mEq/L, rash improving. Discharged in stable condition with 3-day oral antibiotic course to complete total 10-day therapy."
        ),
    }

    case_b = {
        "id": "longitudinal-cardio-50d",
        "title_zh": "模擬病歷 B：心血管試驗受試者（50 天跨病房轉 CCU・16 筆醫囑）",
        "title_en": "Simulated Case B: Cardiology Trial Subject (50-Day Span · Ward→CCU Transfer · 16 Raw Orders)",
        "subtitle_zh": "含外院與本院降血脂藥提前續領、心衰竭水腫住院利尿劑加量、6C 病房轉 CCU 重複醫囑、中央靜脈導管術前預防用藥與生理食鹽水排除（整合藥局調劑／ADT／eMAR／處置紀錄佐證）",
        "subtitle_en": "16 raw orders featuring outside-clinic vs. hospital early refill, inpatient diuretic uptitration, Ward→CCU bed transfer duplication, CVC procedure prophylaxis, and non-ConMed exclusions",
        "patient_code": "SUBJ-CV-0288",
        "demographics_zh": "71 歲女性 · 心血管結果臨床試驗（Trial Day 1 = 2026-03-01）",
        "demographics_en": "71yo Female · Cardiovascular Outcomes Trial (Trial Day 1 = 2026-03-01)",
        "clinical_course_zh": (
            "【既往病史】冠心病（試驗收案疾病）、高血脂、胃食道逆流（外院領藥，3/03 本院門診提前續領同成分降血脂藥）。\n"
            "【試驗期與本次住院原因】3/01 開始口服試驗用藥；3/12 因急性心衰竭併下肢水腫住進 6C 病房，3/14 尿量減少併低血氧（SpO2 91%）轉床至 CCU 調升利尿劑，期間併發低血鉀（K+ 3.2）並放置中央靜脈導管（術前預防藥），3/18 改善出院。"
        ),
        "clinical_course_en": (
            "Past Medical History: CAD (Index Disease), hyperlipidemia, GERD (outside clinic refill + Mar 3 early hospital generic statin refill).\n"
            "Trial Course & Current Admission: Mar 1 oral IP start; Mar 12 admitted to Ward 6C for acute decompensated HF/edema, transferred to CCU Mar 14 (SpO2 91%, diuretic escalation), complicated by hypokalemia (K+ 3.2) and central line prophylaxis; discharged Mar 18."
        ),
        "trial_day1": "2026-03-01",
        "protocol_config": {
            "protocol_id": "CARDIO-OUTCOME-2026",
            "study_drug_keywords": ["IP-2026", "Study Drug"],
            "premed_ingredients": [],
            "require_same_day_as_ip": True,
            "ctcae_version": "NCI-CTCAE v5.0",
            "exclude_index_disease_therapy": True,
            "ctcae_min_ae_grade": 2,
        },
        "adt_transfers": [
            {"event_id": "ADT-B1", "event_type": "OUTSIDE_CLINIC", "care_unit": "Community Clinic", "in_time": "2026-02-10 10:00", "out_time": "2026-02-10 10:30"},
            {"event_id": "ADT-B2", "event_type": "OPD_VISIT", "care_unit": "Cardiology OPD", "in_time": "2026-03-03 09:00", "out_time": "2026-03-03 09:45"},
            {"event_id": "ADT-B3", "event_type": "INPATIENT_ADMIT", "care_unit": "Cardiology Ward 6C", "in_time": "2026-03-12 14:20", "out_time": "2026-03-14 08:40"},
            {"event_id": "ADT-B4", "event_type": "BED_TRANSFER", "care_unit": "Cardiac ICU (CCU)", "in_time": "2026-03-14 08:40", "out_time": "2026-03-18 11:00"},
            {"event_id": "ADT-B5", "event_type": "DISCHARGE", "care_unit": "Cardiac ICU (CCU)", "in_time": "2026-03-18 11:00", "out_time": "2026-03-18 11:00"},
        ],
        "diagnoses_icd10": [
            {"icd10": "I25.10", "description": "Atherosclerotic heart disease (MH)", "description_zh": "冠狀動脈心臟病（既往病史）", "onset_date": "2018-06-01", "status": "CHRONIC_MH"},
            {"icd10": "E78.5", "description": "Hyperlipidemia (MH)", "description_zh": "高血脂症（既往病史）", "onset_date": "2019-03-15", "status": "CHRONIC_MH"},
            {"icd10": "K21.9", "description": "Gastro-esophageal reflux disease (MH)", "description_zh": "胃食道逆流（既往病史）", "onset_date": "2022-05-10", "status": "CHRONIC_MH"},
            {"icd10": "I50.9", "description": "Acute decompensated heart failure / fluid overload", "description_zh": "急性心衰竭合併下肢水腫", "onset_date": "2026-03-12", "status": "NEW_AE"},
            {"icd10": "K29.70", "description": "Acute gastritis / dyspepsia", "description_zh": "住院期急性上腹不適", "onset_date": "2026-03-15", "status": "NEW_AE"},
        ],
        "labs_vitals": [
            {"date": "2026-03-12", "item": "NT-proBNP / Weight", "value": "3,420 pg/mL · +3.5 kg edema", "flag": "HIGH", "linked_drugs": ["FUROSEMIDE"]},
            {"date": "2026-03-14", "item": "Urine Output / SpO2", "value": "Low UO 450 mL/24h · SpO2 91%", "flag": "LOW", "linked_drugs": ["FUROSEMIDE"]},
            {"date": "2026-03-15", "item": "Serum Potassium (K+)", "value": "3.2 mEq/L", "flag": "LOW", "linked_drugs": ["POTASSIUM CHLORIDE"]},
        ],
        "emar_records": [
            {"order_id": "ORD-B06", "first_admin": "2026-03-12 16:00", "last_admin": "2026-03-14 07:00", "doses_given": 2, "status": "STOPPED_AFTER_TRANSFER", "note_zh": "3/14 08:40 轉入 CCU 後停用 6C 醫囑"},
            {"order_id": "ORD-B09", "first_admin": "2026-03-14 10:00", "last_admin": "2026-03-18 09:00", "doses_given": 5, "status": "COMPLETED", "note_zh": "CCU 持續給藥"},
            {"order_id": "ORD-B08", "first_admin": "2026-03-12 18:00", "last_admin": "2026-03-13 18:00", "doses_given": 2, "status": "DOSE_CHANGED", "note_zh": "3/14 因利尿反應不佳調升劑量"},
            {"order_id": "ORD-B10", "first_admin": "2026-03-14 09:30", "last_admin": "2026-03-18 08:00", "doses_given": 9, "status": "COMPLETED", "note_zh": "CCU 加量利尿治療"},
        ],
        "dispense_records": [
            {"dispense_id": "DSP-B1", "order_id": "ORD-B04", "dispense_date": "2026-03-03", "quantity_days": 28, "status": "COMPLETED", "pharmacy_unit": "門診藥局 (OPD Pharmacy)", "note_zh": "本院實領學名藥 Atorvastatin 28 天量（與外院 Lipitor 重疊 7 天）"},
            {"dispense_id": "DSP-B2", "order_id": "ORD-B06", "dispense_date": "2026-03-12", "quantity_days": 2, "status": "RETURNED_TRANSFER", "pharmacy_unit": "住院藥局 (UDD)", "note_zh": "3/14 轉入 CCU 後退回 6C 剩餘 3 天量 Concor"},
            {"dispense_id": "DSP-B3", "order_id": "ORD-B16", "dispense_date": "2026-03-18", "quantity_days": 7, "status": "COMPLETED", "pharmacy_unit": "出院領藥櫃檯", "note_zh": "出院帶藥實發 Lasix 40mg QD 7 天份"},
        ],
        "procedures": [
            {"procedure_id": "PRC-B1", "date": "2026-03-15", "code": "02HV33Z", "description": "Insertion of Central Venous Catheter (Right IJV)", "description_zh": "右側內頸靜脈中央靜脈導管置入術（CVC）", "unit": "Cardiac ICU (CCU)", "note_zh": "客觀佐證同日 Cefazolin 1g IV STAT 為侵入性處置前預防性抗生素"},
        ],
        "allergies": [
            {"allergy_id": "ALG-B1", "recorded_date": "2018-03-20", "substance": "Sulfonamide Antibiotics", "reaction": "Localized skin rash", "reaction_zh": "磺胺類抗生素局部皮疹（既往過敏史）", "severity": "MILD", "status": "ACTIVE"},
        ],
        "orders": [
            {"order_id": "ORD-B01", "drug_name_raw": "Lipitor 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-10", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Community Clinic"},
            {"order_id": "ORD-B02", "drug_name_raw": "Bokey 100mg Cap", "dose": "100 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-10", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Community Clinic"},
            {"order_id": "ORD-B03", "drug_name_raw": "IP-2026 Study Drug 50mg Tab", "dose": "50 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-01", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Trial Clinic"},
            {"order_id": "ORD-B04", "drug_name_raw": "Atorvastatin 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-03", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-B05", "drug_name_raw": "Nexium 40mg Tab", "dose": "40 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-02-10", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Community Clinic"},
            {"order_id": "ORD-B06", "drug_name_raw": "Concor 5mg Tab", "dose": "5 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-12", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Cardiology Ward 6C"},
            {"order_id": "ORD-B07", "drug_name_raw": "0.9% Normal Saline Flush", "dose": "10 mL", "frequency": "Q12H", "route": "IV",
             "start_date": "2026-03-12", "days_supply": 6, "care_setting": "WARD", "prescriber_dept": "Cardiology Ward 6C"},
            {"order_id": "ORD-B08", "drug_name_raw": "Lasix 20mg Tab", "dose": "20 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-12", "days_supply": 5, "care_setting": "WARD", "prescriber_dept": "Cardiology Ward 6C"},
            {"order_id": "ORD-B09", "drug_name_raw": "Concor 5mg Tab", "dose": "5 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-14", "days_supply": 5, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B10", "drug_name_raw": "Lasix 40mg Tab", "dose": "40 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-14", "days_supply": 5, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B11", "drug_name_raw": "Cefazolin 1g Inj", "dose": "1000 mg", "frequency": "STAT", "route": "IV",
             "start_date": "2026-03-15", "days_supply": 1, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B12", "drug_name_raw": "Slow-K 600mg Tab", "dose": "600 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-15", "days_supply": 4, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B13", "drug_name_raw": "Gaster 20mg Tab", "dose": "20 mg", "frequency": "BID", "route": "PO",
             "start_date": "2026-03-15", "days_supply": 5, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B14", "drug_name_raw": "Stilnox 10mg Tab", "dose": "10 mg", "frequency": "HS PRN", "route": "PO",
             "start_date": "2026-03-14", "days_supply": 4, "care_setting": "ICU", "prescriber_dept": "Cardiac ICU (CCU)"},
            {"order_id": "ORD-B15", "drug_name_raw": "Bokey 100mg Cap", "dose": "100 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-10", "days_supply": 28, "care_setting": "OPD", "prescriber_dept": "Cardiology OPD"},
            {"order_id": "ORD-B16", "drug_name_raw": "Lasix 40mg Tab", "dose": "40 mg", "frequency": "QD", "route": "PO",
             "start_date": "2026-03-18", "days_supply": 7, "care_setting": "OPD", "prescriber_dept": "Discharge Rx"},
        ],
        "clinical_note": (
            "[2026-02-10 Community Clinic]\n"
            "Chronic CAD, dyslipidemia, GERD. Stable on baseline Aspirin, Lipitor, Nexium x28d.\n\n"
            "[2026-03-03 Cardiology OPD]\n"
            "Scheduled trial enrollment follow-up. Patient requested hospital refill of statin alongside blood draw visit.\n\n"
            "[2026-03-12 Ward 6C Admission Note]\n"
            "S: Progressive bilateral leg edema and orthopnea x4 days.\n"
            "O: Weight +3.5kg, bibasilar crackles, NT-proBNP 3420 pg/mL.\n"
            "A: Acute decompensated heart failure.\n"
            "P: Admit for diuresis and telemetry; initiate oral loop diuretic and beta-blocker.\n\n"
            "[2026-03-14 ~ 03-15 CCU Progress Note]\n"
            "03-14: Persistent oliguria (450 mL/24h) and mild desaturation (SpO2 91%); transferred to CCU for intensive monitoring. Escalated diuretic regimen.\n"
            "03-15: Pre-procedure antimicrobial prophylaxis prior to central venous line placement. Morning K+ 3.2 mEq/L -> start oral KCl. Mild epigastric burning -> add H2 blocker.\n\n"
            "[2026-03-18 Discharge Summary]\n"
            "Euvolemic, SpO2 97% on room air, K+ 4.1. Discharged on reduced maintenance oral diuretic 40mg QD x7d."
        ),
    }

    return [case_a, case_b]


if __name__ == "__main__":
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_path = os.path.join(root_dir, "web", "src", "data", "longitudinalCases.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    cases = build_longitudinal_cases()
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(cases, f, ensure_ascii=False, indent=2)
    print(f"Exported {len(cases)} longitudinal multi-source EHR cases -> {out_path}")
