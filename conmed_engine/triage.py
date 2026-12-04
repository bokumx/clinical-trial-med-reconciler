"""
Structured EHR diagnosis classification, advisory NCI-CTCAE v5.0 estimation,
and Stage 2 EDC ConMed triage (zero third-party dependencies, 1:1 parity with TS domain/triage/).
"""

from __future__ import annotations

import re

from .parsers import diff_days, parse_iso_date
from .terminology import normalize_route_group

ATC_TO_ICD_PREFIXES: dict[str, list[str]] = {
    "C08": ["I10", "I11", "I48"],
    "C01": ["I48", "I50"],
    "C09": ["I10", "I11", "I50"],
    "C07": ["I10", "I25", "I48", "I50"],
    "C03": ["I50", "R60", "I10"],
    "A10": ["E11", "E10", "R73"],
    "C10": ["E78"],
    "B01": ["I25", "I63", "I48"],
    "A02": ["K21", "K29", "K25"],
    "J01": ["N39", "J18", "J01", "J06", "L03"],
    "A12": ["E87"],
    "R06": ["L27", "L50", "J30"],
    "N02": ["R50", "M54", "N39"],
    "M01": ["M54", "R52", "M19"],
    "L01": ["C34", "C61", "C50", "D07"],
}

ATC_TO_CONDITION_KEYWORDS: dict[str, list[str]] = {
    "C08": ["hypertension", "atrial fibrillation", "arrhythmia", "angina", "高血壓", "心房顫動"],
    "C01": ["atrial fibrillation", "heart failure", "arrhythmia", "心房顫動", "心臟衰竭"],
    "C09": ["hypertension", "heart failure", "高血壓", "心臟衰竭"],
    "C07": ["hypertension", "atrial fibrillation", "coronary", "heart failure", "tachycardia", "心房顫動", "冠狀動脈"],
    "C03": ["heart failure", "edema", "hypertension", "overload", "心臟衰竭", "水腫"],
    "A10": ["diabetes", "prediabetes", "hyperglycemia", "糖尿病"],
    "C10": ["hyperlipidemia", "dyslipidemia", "cholesterol", "高血脂"],
    "B01": ["atrial fibrillation", "coronary", "thrombosis", "stroke", "冠狀動脈", "心房顫動"],
    "A02": ["reflux", "gerd", "gastritis", "ulcer", "dyspepsia", "胃食道逆流", "胃炎"],
    "J01": ["sinusitis", "infection", "pneumonia", "bronchitis", "otitis", "pharyngitis", "uti", "cellulitis", "sepsis", "泌尿道感染", "肺炎", "鼻竇炎"],
    "A12": ["hypokalemia", "potassium", "低血鉀"],
    "R06": ["rash", "eruption", "urticaria", "allergic", "rhinitis", "pruritus", "皮疹", "過敏"],
    "R03": ["asthma", "copd", "bronchospasm", "wheezing", "氣喘"],
    "N02": ["fever", "pyrexia", "pain", "headache", "發燒", "疼痛"],
    "M01": ["pain", "arthritis", "sprain", "osteoarthritis", "inflammation", "疼痛", "關節炎"],
    "L01": ["carcinoma", "neoplasm", "cancer", "malignant", "tumor", "lymphoma", "leukemia", "癌", "腫瘤"],
    "H03": ["hypothyroidism", "thyroid", "甲狀腺"],
    "N05": ["anxiety", "insomnia", "seizure", "panic", "焦慮", "失眠"],
    "N06": ["depression", "anxiety", "憂鬱", "焦慮"],
}

INDEX_DISEASE_RE = re.compile(
    r"(carcinoma|neoplasm|cancer|malignant|nsclc|adenocarcinoma|tumor|leukemia|lymphoma|惡性腫瘤|肺癌|攝護腺)",
    re.IGNORECASE,
)
_ISO_PREFIX_RE = re.compile(r"^\d{4}(?:-\d{2}(?:-\d{2})?)?$")

_NO_CTCAE = {
    "ctcae_grade": None,
    "ctcae_term": None,
    "ctcae_rationale_zh": None,
    "ctcae_rationale_en": None,
}


def classify_diagnoses_by_trial_day1(diagnoses: list[dict], trial_day1: str | None = None) -> list[dict]:
    """Classify Diagnosis/Condition items relative to Trial Day 1 (guards undated 'UNKNOWN' values)."""
    out: list[dict] = []
    for dx in diagnoses:
        is_neo = bool(INDEX_DISEASE_RE.search(f"{dx.get('description', '')} {dx.get('description_zh', '')}"))
        if dx.get("status") == "INDEX_DISEASE":
            out.append(dict(dx))
            continue
        if not trial_day1:
            rec = dict(dx)
            if is_neo:
                rec["status"] = "INDEX_DISEASE"
            out.append(rec)
            continue

        onset = str(dx.get("onset_date") or "").strip()
        rec = dict(dx)
        if not onset or not _ISO_PREFIX_RE.match(onset):
            rec["status"] = "INDEX_DISEASE" if is_neo else ("NEW_AE" if dx.get("status") == "NEW_AE" else "CHRONIC_MH")
        elif len(onset) == 4:
            rec["status"] = (
                "INDEX_DISEASE" if is_neo else "CHRONIC_MH"
            ) if onset < trial_day1[:4] else (dx.get("status") or "CHRONIC_MH")
        elif onset < trial_day1:
            rec["status"] = "INDEX_DISEASE" if is_neo else "CHRONIC_MH"
        else:
            rec["status"] = "NEW_AE"
        out.append(rec)
    return out


def estimate_ctcae_v5(
    ord_item: dict,
    matched_dx: dict | None,
    matched_lab: dict | None,
    is_uncorroborated: bool,
) -> dict:
    """Advisory NCI-CTCAE v5.0 grading signal (identical thresholds to web/src/domain/triage/ctcaeEstimator.ts)."""
    dx_desc = (matched_dx or {}).get("description", "")
    dx_lower = dx_desc.lower()
    lab_item = (matched_lab or {}).get("item", "").lower()
    lab_val = str((matched_lab or {}).get("value", ""))
    icd10 = str((matched_dx or {}).get("icd10", ""))

    term = dx_desc or "Unspecified Clinical Event (PI Review)"
    if "urinary tract" in dx_lower or icd10.startswith("N39"):
        term = "Urinary tract infection"
    elif "sinusitis" in dx_lower:
        term = "Sinusitis"
    elif "pneumonia" in dx_lower:
        term = "Lung infection"
    elif "hypokalemia" in dx_lower or "potassium" in lab_item:
        term = "Hypokalemia"
    elif "rash" in dx_lower or "eruption" in dx_lower:
        term = "Rash maculo-papular"
    elif "heart failure" in dx_lower or "edema" in dx_lower:
        term = "Heart failure"
    elif "hypertension" in dx_lower or "blood pressure" in lab_item:
        term = "Hypertension"
    elif "temperature" in lab_item or "fever" in dx_lower:
        term = "Fever"
    elif ord_item.get("cmdecod") in ("LORAZEPAM", "ZOLPIDEM"):
        term = "Insomnia"
    elif str(ord_item.get("atc_code", "")).startswith(("M01", "N02")):
        term = "Pain"

    if is_uncorroborated:
        return {
            "grade": 1,
            "term": term,
            "rationale_zh": "AI 輔助訊號（疑似 CTCAE v5.0 Grade 1）：無對應新診斷或異常檢驗之輔助用藥，須由 PI 進行醫療判定（是否列為 AE 及分級）",
            "rationale_en": "AI Triage Signal (Suspected CTCAE v5.0 Grade 1): supportive Rx without objective dx/lab; requires PI medical determination",
        }

    severe_bp = False
    if "blood pressure" in lab_item:
        m_bp = re.search(r"(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", lab_val)
        if m_bp and (float(m_bp.group(1)) >= 160 or float(m_bp.group(2)) >= 100):
            severe_bp = True

    severe_hypoxia = False
    if "spo2" in lab_item or "oxygen" in lab_item:
        m_spo2 = (
            re.search(r"(?:spo2|o2\s*sat|oxygen)[^0-9]{0,12}(\d+(?:\.\d+)?)", lab_val, re.IGNORECASE)
            or re.search(r"(\d+(?:\.\d+)?)\s*%", lab_val)
            or re.search(r"(\d+(?:\.\d+)?)", lab_val)
        )
        if m_spo2 and float(m_spo2.group(1)) < 88:
            severe_hypoxia = True

    hypok_grade = 0
    if "potassium" in lab_item:
        m_k = re.search(r"(\d+(?:\.\d+)?)", lab_val)
        if m_k:
            k_val = float(m_k.group(1))
            if k_val < 2.5:
                hypok_grade = 4
            elif k_val < 3.0:
                hypok_grade = 3
            elif k_val < 3.5:
                hypok_grade = 2

    if hypok_grade == 4:
        return {
            "grade": 4,
            "term": term,
            "rationale_zh": f"AI 輔助訊號（疑似 CTCAE v5.0 Grade 4 危及生命：血鉀 {lab_val} < 2.5 mmol/L）— 須由 PI 緊急確認並評估 SAE 通報",
            "rationale_en": f"AI Triage Signal (Suspected CTCAE v5.0 Grade 4 Life-Threatening: K+ {lab_val} < 2.5 mmol/L) — urgent PI confirmation & SAE check",
        }

    is_hospitalized = ord_item.get("care_setting") in ("ER", "WARD", "ICU")
    is_iv = normalize_route_group(ord_item.get("route", "")) == "IV"
    atc = str(ord_item.get("atc_code", ""))
    acute_inf_hosp = (atc.startswith("J01") or any(k in dx_lower for k in ("infection", "pneumonia", "sepsis"))) and is_hospitalized
    hf_hosp = ("heart failure" in dx_lower or atc.startswith("C03")) and is_hospitalized

    if severe_bp or severe_hypoxia or hypok_grade == 3 or acute_inf_hosp or hf_hosp or (is_hospitalized and is_iv and matched_dx is not None):
        driver_zh = (
            f"血壓達 ≥160/100 mmHg（{lab_val}）" if severe_bp else
            f"血氧飽和度 <88%（{lab_val}）" if severe_hypoxia else
            f"血鉀 <3.0 mmol/L（{lab_val}）" if hypok_grade == 3 else
            "急性感染致急診／住院處置" if acute_inf_hosp else
            "心衰竭惡化致住院／利尿處置" if hf_hosp else
            "住院靜脈給藥介入"
        )
        driver_en = (
            f"BP >= 160/100 mmHg ({lab_val})" if severe_bp else
            f"SpO2 < 88% ({lab_val})" if severe_hypoxia else
            f"K+ < 3.0 mmol/L ({lab_val})" if hypok_grade == 3 else
            "Acute infection requiring ER/inpatient care" if acute_inf_hosp else
            "Decompensated heart failure inpatient therapy" if hf_hosp else
            "Inpatient IV intervention"
        )
        return {
            "grade": 3,
            "term": term,
            "rationale_zh": f"AI 輔助訊號（疑似 CTCAE v5.0 Grade 3：{driver_zh}）— 嚴重程度與是否屬 SAE 須由 PI 進行最終醫療裁定",
            "rationale_en": f"AI Triage Signal (Suspected CTCAE v5.0 Grade 3: {driver_en}) — final grading & SAE seriousness require PI determination",
        }

    return {
        "grade": 2,
        "term": term,
        "rationale_zh": "AI 輔助訊號（疑似 CTCAE v5.0 Grade 2：具對應診斷或客觀異常且有處方醫療介入）— 最終分級須由 PI 確認",
        "rationale_en": "AI Triage Signal (Suspected CTCAE v5.0 Grade 2: corroborated dx/lab with prescription therapy) — PI confirmation required",
    }


def _format_lab_zh(lv: dict) -> str:
    item = lv.get("item", "")
    label = (
        "血壓偏高" if "Blood Pressure" in item else
        "發燒" if "Temperature" in item else
        "低血鉀" if "Potassium" in item else
        "檢驗異常"
    )
    return f"{label} {lv.get('value', '')}（{str(lv.get('date', ''))[5:]}）"


def _format_lab_en(lv: dict) -> str:
    return f"{lv.get('item', '')}: {lv.get('value', '')} ({str(lv.get('date', ''))[5:]})"


def triage_order(
    ord_item: dict,
    trial_day1: str | None,
    ehr: dict | None,
    ip_dates: set[str],
) -> dict:
    """Stage 2 structured EHR EDC triage classifier (1:1 parity with TS orderTriage.ts)."""
    ehr = ehr or {}
    protocol = ehr.get("protocol_config") or {}
    exclude_index = protocol.get("exclude_index_disease_therapy") is not False
    ctcae_min_ae_grade = protocol.get("ctcae_min_ae_grade", 2)
    raw_lower = str(ord_item.get("cmtrt", "")).lower()

    is_protocol_ip = ord_item.get("atc_code") == "STUDY-IP" or (
        not ord_item.get("is_mapped")
        and any(
            kw.strip() and kw.strip().lower() in raw_lower
            for kw in (protocol.get("study_drug_keywords") or [])
        )
    )

    decod_parts = [c.strip().upper() for c in str(ord_item.get("cmdecod", "")).split(" / ")]
    atc_code = str(ord_item.get("atc_code", ""))
    is_prohibited = any(
        ing.strip().upper() in decod_parts for ing in (protocol.get("prohibited_ingredients") or [])
    ) or any(
        bool(pfx) and atc_code.startswith(pfx.upper()) for pfx in (protocol.get("prohibited_atc_prefixes") or [])
    )

    # 1A. Non-ConMed exclusions
    if is_protocol_ip or ord_item.get("is_non_conmed"):
        pid = protocol.get("protocol_id") or "Protocol"
        return {
            "category": "EXCLUDE_NON_CONMED",
            "reason_zh": (
                f"符合計畫書 {pid} 之試驗研究用藥（登錄於 EX 表單，不填入 ConMed）"
                if is_protocol_ip
                else "靜脈沖管或點滴稀釋液（依臨床試驗規範排除，不需登錄 ConMed）"
            ),
            "reason_en": (
                f"Matches {pid} investigational product (logged in EX domain, excluded from ConMed)"
                if is_protocol_ip
                else "IV flush/diluent (excluded per clinical trial ConMed guidelines)"
            ),
            "sources_zh": ["Protocol 試驗藥排除 (EX)" if is_protocol_ip else "沖管／稀釋液排除"],
            "sources_en": ["Protocol Study Drug (EX)" if is_protocol_ip else "IV Flush Excluded"],
            "indication_hint": None,
            **_NO_CTCAE,
            "is_prohibited": False,
        }

    # 1B. Unadministered eMAR / cancelled dispense
    emar_rec = next((e for e in (ehr.get("emar_records") or []) if e.get("order_id") == ord_item["order_id"]), None)
    disp_rec = next((d for d in (ehr.get("dispense_records") or []) if d.get("order_id") == ord_item["order_id"]), None)
    if (
        (emar_rec and (emar_rec.get("doses_given") == 0 or re.search(r"NOT_GIVEN|CANCELLED", str(emar_rec.get("status", "")), re.IGNORECASE)))
        or (disp_rec and re.search(r"CANCELLED|ENTERED-IN-ERROR", str(disp_rec.get("status", "")), re.IGNORECASE))
    ):
        return {
            "category": "EXCLUDE_NON_CONMED",
            "reason_zh": (
                f"交叉比對 eMAR 顯示實際給藥 0 劑（狀態：{emar_rec['status']}），依臨床試驗 EDC 規範未實際服藥不登錄 ConMed"
                if emar_rec
                else f"藥局調劑紀錄狀態為 {disp_rec['status']}（未實際發藥），排除不登錄 ConMed"
            ),
            "reason_en": (
                f"eMAR confirms 0 doses administered ({emar_rec['status']}); unadministered orders are excluded from EDC ConMed"
                if emar_rec
                else f"Pharmacy dispense status is {disp_rec['status']}; excluded from EDC ConMed"
            ),
            "sources_zh": [f"eMAR 實給 0 劑 ({emar_rec['status']})" if emar_rec else f"藥局取消 ({disp_rec['status']})"],
            "sources_en": [f"eMAR 0 Doses ({emar_rec['status']})" if emar_rec else f"Dispense Cancelled ({disp_rec['status']})"],
            "indication_hint": None,
            **_NO_CTCAE,
            "is_prohibited": False,
        }

    diagnoses = classify_diagnoses_by_trial_day1(ehr.get("diagnoses_icd10") or [], trial_day1)
    labs = ehr.get("labs_vitals") or []
    procedures = ehr.get("procedures") or []
    allergies = ehr.get("allergies") or []
    atc3 = atc_code[:3]
    icd_prefixes = ATC_TO_ICD_PREFIXES.get(atc3, [])
    keywords = ATC_TO_CONDITION_KEYWORDS.get(atc3, [])

    def _matches_dx(dx: dict) -> bool:
        if any(str(dx.get("icd10", "")).startswith(p) for p in icd_prefixes):
            return True
        txt = f"{dx.get('description', '')} {dx.get('description_zh', '')}".lower()
        return any(kw in txt for kw in keywords)

    ord_start_dt = parse_iso_date(ord_item["start_date"])

    def _within_days(date_str: str, max_abs: int) -> bool:
        d = parse_iso_date(date_str)
        return ord_start_dt is not None and d is not None and abs(diff_days(ord_start_dt, d)) <= max_abs

    matched_proc = next((p for p in procedures if _within_days(str(p.get("date", "")), 1)), None)
    matched_allergy = (
        next(
            (
                al for al in allergies
                if str(al.get("recorded_date", "")) >= (trial_day1 or "")
                and _within_days(str(al.get("recorded_date", "")), 2)
            ),
            None,
        )
        if atc_code.startswith(("R06", "H02"))
        else None
    )
    matched_lab = next(
        (
            lv for lv in labs
            if lv.get("flag") != "NORMAL"
            and ord_item["cmdecod"] in (lv.get("linked_drugs") or [])
            and _within_days(str(lv.get("date", "")), 2)
        ),
        None,
    )

    # 2A. Protocol Pre-medication (never swallows same-day Allergy IRR rescue)
    premed_list = [x.upper() for x in (protocol.get("premed_ingredients") or [])]
    in_premed = ord_item["cmdecod"].upper() in premed_list
    same_day_ip = ord_item["start_date"] in ip_dates
    passes_ip_rule = same_day_ip if protocol.get("require_same_day_as_ip") else True
    has_same_day_allergy = bool(matched_allergy and matched_allergy.get("recorded_date") == ord_item["start_date"])

    if in_premed and passes_ip_rule and not has_same_day_allergy:
        pid = protocol.get("protocol_id") or "Protocol"
        return {
            "category": "PROPHYLAXIS",
            "reason_zh": (
                f"符合計畫書 {pid} 規範之 Pre-medication 成分（{ord_item['cmdecod']}），且與試驗用藥同日（{ord_item['start_date']}）給藥（請確認非輸注過敏反應救援）"
                if same_day_ip
                else f"符合計畫書 {pid} 規範之 Pre-medication 成分（{ord_item['cmdecod']}）"
            ),
            "reason_en": (
                f"Matches {pid} Protocol pre-medication list ({ord_item['cmdecod']}) on study drug dosing date ({ord_item['start_date']}); confirm not IRR rescue"
                if same_day_ip
                else f"Matches {pid} Protocol pre-medication list ({ord_item['cmdecod']})"
            ),
            "sources_zh": [f"Protocol {pid} 前處置（同日 {ord_item['start_date'][5:]}）" if same_day_ip else f"Protocol {pid} 前處置清單"],
            "sources_en": [f"Protocol {pid} Pre-med ({ord_item['start_date'][5:]} IP day)" if same_day_ip else f"Protocol {pid} Pre-med List"],
            "indication_hint": f"Protocol Pre-medication ({pid})",
            **_NO_CTCAE,
            "is_prohibited": is_prohibited,
        }

    # 2B. Surgical / invasive procedure prophylaxis
    if ord_item["cmdecod"] == "CEFAZOLIN" and ord_item["is_stat"] and normalize_route_group(ord_item["route"]) == "IV" and matched_proc:
        return {
            "category": "PROPHYLAXIS",
            "reason_zh": f"對應同日處置紀錄「{matched_proc['description_zh']}」（{matched_proc['code']}），屬侵入性處置前預防性抗生素",
            "reason_en": f"Corroborated by same-day Procedure \"{matched_proc['description']}\" ({matched_proc['code']}) — pre-procedure prophylaxis",
            "sources_zh": [f"處置紀錄：{matched_proc['description_zh']}（{matched_proc['code']}）", "術前預防用藥"],
            "sources_en": [f"Procedure: {matched_proc['description']} ({matched_proc['code']})", "Prophylaxis"],
            "indication_hint": f"Procedure Prophylaxis ({matched_proc['description']})",
            **_NO_CTCAE,
            "is_prohibited": is_prohibited,
        }

    allow_same_day_fb = (not ord_item["is_mapped"]) and (not ord_item["is_prn"])
    matched_index_dx = next(
        (
            dx for dx in diagnoses
            if dx.get("status") == "INDEX_DISEASE"
            and (_matches_dx(dx) or (allow_same_day_fb and _within_days(str(dx.get("onset_date", "")), 1)))
        ),
        None,
    )

    def _new_ae_window(dx: dict) -> bool:
        d = parse_iso_date(str(dx.get("onset_date", "")))
        if ord_start_dt is None or d is None:
            return False
        delta = diff_days(ord_start_dt, d)
        return -2 <= delta <= 14

    matched_new_ae_dx = next(
        (dx for dx in diagnoses if dx.get("status") == "NEW_AE" and _matches_dx(dx) and _new_ae_window(dx)),
        None,
    ) or (
        next((dx for dx in diagnoses if dx.get("status") == "NEW_AE" and _within_days(str(dx.get("onset_date", "")), 1)), None)
        if allow_same_day_fb
        else None
    )

    matched_chronic_mh_dx = next(
        (dx for dx in diagnoses if dx.get("status") == "CHRONIC_MH" and _matches_dx(dx)),
        None,
    ) or (
        next((dx for dx in diagnoses if dx.get("status") == "CHRONIC_MH" and _within_days(str(dx.get("onset_date", "")), 1)), None)
        if allow_same_day_fb
        else None
    )

    started_before_day1 = bool(trial_day1 and ord_item["start_date"] < trial_day1)

    # 4B. Prior Antineoplastic Therapy (< Day 1 -> MH; >= Day 1 -> Pending PI)
    if exclude_index and (atc_code.startswith("L01") or (matched_index_dx and atc_code.startswith("L"))):
        if started_before_day1:
            return {
                "category": "MH",
                "reason_zh": f"依計畫書規範，試驗前（< Day 1）抗癌化療藥（{ord_item['cmdecod']}）屬既往腫瘤治療史（Prior Cancer Therapy / MH）",
                "reason_en": f"Prior antineoplastic therapy ({ord_item['cmdecod']}) initiated before Day 1 -> Prior Cancer Therapy (MH)",
                "sources_zh": [
                    f"{matched_index_dx['description_zh']}（{str(matched_index_dx['onset_date'])[:4]} · {matched_index_dx['icd10']}）" if matched_index_dx else "基礎惡性腫瘤治療 (ATC L01)",
                    "Protocol 既往腫瘤治療",
                ],
                "sources_en": [
                    f"{matched_index_dx['description']} ({str(matched_index_dx['onset_date'])[:4]} · {matched_index_dx['icd10']})" if matched_index_dx else "Index Malignancy Therapy (ATC L01)",
                    "Protocol Prior Cancer Therapy",
                ],
                "indication_hint": matched_index_dx["description"] if matched_index_dx else ord_item["default_indication"],
                **_NO_CTCAE,
                "is_prohibited": is_prohibited,
            }
        return {
            "category": "PENDING_PI_CS_NCS",
            "reason_zh": f"試驗起日（≥ Day 1）新開立抗癌藥物（{ord_item['cmdecod']}，ATC L01）——須由 PI 確認屬試驗背景化療（EX/EC）、後續抗癌治療或第二原發惡性腫瘤 SAE",
            "reason_en": f"On/Post-Day 1 antineoplastic therapy ({ord_item['cmdecod']}, ATC L01) — requires PI review (Background Chemo EX/EC vs. Subsequent Therapy vs. Second Primary Malignancy SAE)",
            "sources_zh": ["試驗期抗癌藥 (ATC L01)", "待 PI 確認（非自動歸 MH）"],
            "sources_en": ["On-Study Antineoplastic (L01)", "Pending PI Review"],
            "indication_hint": matched_index_dx["description"] if matched_index_dx else None,
            **_NO_CTCAE,
            "is_prohibited": is_prohibited,
        }

    # 5. Uncorroborated Post-Day 1 PRN
    if ord_item["is_prn"] and not matched_new_ae_dx and not matched_lab and not started_before_day1:
        ctcae = estimate_ctcae_v5(ord_item, None, None, True)
        is_g1_ae = ctcae_min_ae_grade == 1
        return {
            "category": "AE" if is_g1_ae else "PENDING_PI_CS_NCS",
            "reason_zh": (
                f"計畫書門檻設為 Grade ≥ 1：PRN 輔助用藥標記為疑似 AE 訊號（{ctcae['rationale_zh']}）"
                if is_g1_ae
                else "必要時（PRN）症狀輔助用藥，缺乏對應新診斷或檢驗異常——標記為待 PI 醫療裁定（是否列為 AE 及分級）"
            ),
            "reason_en": (
                f"Protocol threshold Grade >= 1: PRN supportive Rx flagged as suspected AE signal ({ctcae['rationale_en']})"
                if is_g1_ae
                else "As-needed (PRN) supportive Rx without objective dx/lab — flagged for PI medical determination (AE vs. non-AE)"
            ),
            "sources_zh": ["必要時給藥 (PRN)", "AI 輔助訊號 Gr.1（待 PI 確認）" if is_g1_ae else "待 PI 醫療裁定"],
            "sources_en": ["As-Needed (PRN)", "AI Signal Gr.1 (PI Review)" if is_g1_ae else "Pending PI Determination"],
            "indication_hint": None,
            "ctcae_grade": ctcae["grade"],
            "ctcae_term": ctcae["term"],
            "ctcae_rationale_zh": ctcae["rationale_zh"],
            "ctcae_rationale_en": ctcae["rationale_en"],
            "is_prohibited": is_prohibited,
        }

    # 6. Chronic MH (or Worsening MH TEAE escalation when post-Day 1 abnormal lab exists)
    if matched_chronic_mh_dx and (started_before_day1 or (not matched_new_ae_dx and ord_item["care_setting"] == "OPD")):
        src_zh = [f"{matched_chronic_mh_dx['description_zh']}（{str(matched_chronic_mh_dx['onset_date'])[:4]}起 · {matched_chronic_mh_dx['icd10']}）"]
        src_en = [f"{matched_chronic_mh_dx['description']} (since {str(matched_chronic_mh_dx['onset_date'])[:4]} · {matched_chronic_mh_dx['icd10']})"]
        if not started_before_day1 and matched_lab:
            src_zh.extend([_format_lab_zh(matched_lab), "疑似既有病史惡化 · 待 PI 裁定 TEAE"])
            src_en.extend([_format_lab_en(matched_lab), "Suspected Worsening MH · Pending PI TEAE Review"])
            c = estimate_ctcae_v5(ord_item, matched_chronic_mh_dx, matched_lab, False)
            return {
                "category": "PENDING_PI_CS_NCS",
                "reason_zh": f"既有病史「{matched_chronic_mh_dx['description_zh']}」於試驗日後出現客觀數值惡化（{matched_lab['value']}）——依 ICH E2A 須由 PI 裁定是否屬既有病史惡化之不良事件（Worsening MH / TEAE）",
                "reason_en": f"Baseline \"{matched_chronic_mh_dx['description']}\" showed post-Day 1 deterioration ({matched_lab['value']}) — requires PI determination for Worsening MH (TEAE) per ICH E2A",
                "sources_zh": src_zh,
                "sources_en": src_en,
                "indication_hint": f"Worsening {matched_chronic_mh_dx['description']}",
                "ctcae_grade": c["grade"],
                "ctcae_term": c["term"],
                "ctcae_rationale_zh": f"疑似既有病史惡化（{c['rationale_zh']}）；請 PI 裁定是否通報 TEAE",
                "ctcae_rationale_en": f"Suspected worsening baseline condition ({c['rationale_en']}); PI to determine TEAE reporting",
                "is_prohibited": is_prohibited,
            }
        return {
            "category": "MH",
            "reason_zh": f"對應既往病史「{matched_chronic_mh_dx['description_zh']}」（{str(matched_chronic_mh_dx['onset_date'])[:4]} 年起 · {matched_chronic_mh_dx['icd10']}）",
            "reason_en": f"Matches baseline history \"{matched_chronic_mh_dx['description']}\" (onset {str(matched_chronic_mh_dx['onset_date'])[:4]} · {matched_chronic_mh_dx['icd10']})",
            "sources_zh": src_zh,
            "sources_en": src_en,
            "indication_hint": matched_chronic_mh_dx["description"],
            **_NO_CTCAE,
            "is_prohibited": is_prohibited,
        }

    # 7. Corroborated Suspected AE
    if matched_new_ae_dx or matched_lab or matched_allergy:
        ctcae = estimate_ctcae_v5(ord_item, matched_new_ae_dx, matched_lab, False)
        src_zh: list[str] = []
        src_en: list[str] = []
        if matched_new_ae_dx:
            src_zh.append(f"{matched_new_ae_dx['description_zh']}（{str(matched_new_ae_dx['onset_date'])[5:]}新發 · {matched_new_ae_dx['icd10']}）")
            src_en.append(f"{matched_new_ae_dx['description']} ({str(matched_new_ae_dx['onset_date'])[5:]} · {matched_new_ae_dx['icd10']})")
        if matched_allergy:
            src_zh.append(f"過敏通報：{matched_allergy['reaction_zh']}（{str(matched_allergy['recorded_date'])[5:]}）")
            src_en.append(f"AllergyIntolerance: {matched_allergy['reaction']} ({str(matched_allergy['recorded_date'])[5:]})")
        if matched_lab:
            src_zh.append(_format_lab_zh(matched_lab))
            src_en.append(_format_lab_en(matched_lab))
        src_zh.append(f"AI 參考分級 Gr.{ctcae['grade']}（待 PI 確認）")
        src_en.append(f"AI Ref Gr.{ctcae['grade']} (PI Confirm)")

        indication_hint = (
            matched_new_ae_dx["description"] if matched_new_ae_dx else
            matched_allergy["reaction"] if matched_allergy else
            (ctcae["term"] or matched_lab["item"]) if matched_lab else None
        )
        return {
            "category": "AE",
            "reason_zh": f"對應試驗期客觀佐證，AI 標記為疑似 AE（參考 Gr.{ctcae['grade']}，最終判定須由 PI 確認）",
            "reason_en": f"Corroborated post-Day 1 clinical signal -> Suspected AE (AI ref Gr.{ctcae['grade']}; PI confirmation required)",
            "sources_zh": src_zh,
            "sources_en": src_en,
            "indication_hint": indication_hint,
            "ctcae_grade": ctcae["grade"],
            "ctcae_term": ctcae["term"],
            "ctcae_rationale_zh": ctcae["rationale_zh"],
            "ctcae_rationale_en": ctcae["rationale_en"],
            "is_prohibited": is_prohibited,
        }

    # 8. Fallback
    if started_before_day1 or matched_chronic_mh_dx or matched_index_dx:
        ref_dx = matched_chronic_mh_dx or matched_index_dx
        return {
            "category": "MH",
            "reason_zh": (
                f"對應既有病史「{ref_dx['description_zh']}」（{ref_dx['icd10']}）"
                if ref_dx
                else f"起藥日（{ord_item['start_date']}）早於試驗起始日（{trial_day1}），歸類為既往病史用藥"
            ),
            "reason_en": (
                f"Matches baseline history \"{ref_dx['description']}\" ({ref_dx['icd10']})"
                if ref_dx
                else f"Initiated ({ord_item['start_date']}) prior to Trial Day 1 ({trial_day1}); baseline MH"
            ),
            "sources_zh": [f"{ref_dx['description_zh']}（{ref_dx['icd10']}）" if ref_dx else "早於試驗起始日 (Day 1 前)"],
            "sources_en": [f"{ref_dx['description']} ({ref_dx['icd10']})" if ref_dx else "Prior to Trial Day 1"],
            "indication_hint": ref_dx["description"] if ref_dx else None,
            **_NO_CTCAE,
            "is_prohibited": is_prohibited,
        }

    ctcae_uncorr = estimate_ctcae_v5(ord_item, None, None, True)
    is_g1_ae = ctcae_min_ae_grade == 1
    return {
        "category": "AE" if is_g1_ae else "PENDING_PI_CS_NCS",
        "reason_zh": (
            f"計畫書門檻設為 Grade ≥ 1：試驗日後新增用藥標記為疑似 AE 訊號（{ord_item['start_date']}，須由 PI 確認）"
            if is_g1_ae
            else f"起藥日（{ord_item['start_date']}）晚於試驗起始日，但尚未對應到明確新發診斷或異常檢驗——須由 PI 醫療裁定是否列為 AE"
        ),
        "reason_en": (
            f"Protocol threshold Grade >= 1: post-Day 1 order flagged as suspected AE signal ({ord_item['start_date']}; PI confirmation required)"
            if is_g1_ae
            else f"Started ({ord_item['start_date']}) on/after Trial Day 1 without corroborated new diagnosis/lab — requires PI medical determination"
        ),
        "sources_zh": ["晚於 Day 1", "AI 參考 Gr.1（待 PI 確認）"] if is_g1_ae else ["晚於 Day 1（缺客觀異常）", "待 PI 醫療裁定"],
        "sources_en": ["Post Day 1", "AI Ref Gr.1 (PI Confirm)"] if is_g1_ae else ["Post Day 1 (No Objective Flag)", "Pending PI Determination"],
        "indication_hint": None,
        "ctcae_grade": ctcae_uncorr["grade"],
        "ctcae_term": ctcae_uncorr["term"],
        "ctcae_rationale_zh": ctcae_uncorr["rationale_zh"],
        "ctcae_rationale_en": ctcae_uncorr["rationale_en"],
        "is_prohibited": is_prohibited,
    }
