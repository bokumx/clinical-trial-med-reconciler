"""
Taiwan Hospital Formulary to WHO ATC / CDISC SDTM CMDECOD Standardization Dictionary.

Preserves original hospital order names (CMTRT) for GCP ALCOA+ / Source Data Verification (SDV),
while mapping brand names, Chinese names, and hospital abbreviations to standardized generic
ingredient names (CMDECOD) and WHO ATC 5th-level codes (CMCLASCD / CMCLAS).
"""

import json
import os
import re
from typing import Dict, List, Optional, Tuple


# Curated Taiwan medical center & clinical trial concomitant medications (79 entries, incl. 2 non-ConMed exclusions)
DRUG_CATALOG: List[Dict] = [
    {
        "cmdecod": "ACETAMINOPHEN",
        "atc_code": "N02BE01",
        "atc_class": "Anilides (Analgesics & Antipyretics)",
        "atc_class_zh": "解熱鎮痛劑",
        "default_indication": "Fever / Pain",
        "aliases": [
            "panadol", "scanol", "tinten", "depyretin", "acetaminophen",
            "paracetamol", "paramol", "普拿疼", "力停疼", "乙醯胺酚", "退燒止痛錠"
        ],
    },
    {
        "cmdecod": "AMLODIPINE",
        "atc_code": "C08CA01",
        "atc_class": "Dihydropyridine Derivatives (Antihypertensives)",
        "atc_class_zh": "鈣離子通道阻斷劑（降壓藥）",
        "default_indication": "Hypertension",
        "aliases": ["norvasc", "amlodipine", "amlo", "amlobest", "脈優", "安壓得穩", "壓血泰"],
    },
    {
        "cmdecod": "LOSARTAN",
        "atc_code": "C09CA01",
        "atc_class": "Angiotensin II Receptor Blockers (ARBs)",
        "atc_class_zh": "血管收縮素受體阻斷劑（降壓藥）",
        "default_indication": "Hypertension",
        "aliases": ["cozaar", "losartan", "losar", "可悅您"],
    },
    {
        "cmdecod": "VALSARTAN",
        "atc_code": "C09CA03",
        "atc_class": "Angiotensin II Receptor Blockers (ARBs)",
        "atc_class_zh": "血管收縮素受體阻斷劑（降壓藥）",
        "default_indication": "Hypertension",
        "aliases": ["diovan", "valsartan", "得安穩"],
    },
    {
        "cmdecod": "BISOPROLOL",
        "atc_code": "C07AB07",
        "atc_class": "Beta Blocking Agents, Selective",
        "atc_class_zh": "選擇性乙型阻斷劑",
        "default_indication": "Hypertension / Tachycardia",
        "aliases": ["concor", "bisoprolol", "bisop", "康肯", "百適歐"],
    },
    {
        "cmdecod": "FUROSEMIDE",
        "atc_code": "C03CA01",
        "atc_class": "High-Ceiling Diuretics (Sulfonamides)",
        "atc_class_zh": "亨利氏環利尿劑",
        "default_indication": "Edema / Fluid Overload",
        "aliases": ["lasix", "furosemide", "rasitol", "來適泄"],
    },
    {
        "cmdecod": "METFORMIN",
        "atc_code": "A10BA02",
        "atc_class": "Biguanides (Blood Glucose Lowering)",
        "atc_class_zh": "雙胍類降血糖藥",
        "default_indication": "Type 2 Diabetes Mellitus",
        "aliases": ["glucophage", "metformin", "bentomin", "loditon", "庫魯化", "泌樂寬", "伏糖"],
    },
    {
        "cmdecod": "EMPAGLIFLOZIN",
        "atc_code": "A10BK03",
        "atc_class": "SGLT2 Inhibitors",
        "atc_class_zh": "SGLT2 抑制劑（降血糖藥）",
        "default_indication": "Type 2 Diabetes Mellitus",
        "aliases": ["jardiance", "empagliflozin", "恩排糖"],
    },
    {
        "cmdecod": "SITAGLIPTIN",
        "atc_code": "A10BH01",
        "atc_class": "DPP-4 Inhibitors",
        "atc_class_zh": "DPP-4 抑制劑（降血糖藥）",
        "default_indication": "Type 2 Diabetes Mellitus",
        "aliases": ["januvia", "sitagliptin", "佳糖維"],
    },
    {
        "cmdecod": "INSULIN GLARGINE",
        "atc_code": "A10AE04",
        "atc_class": "Long-Acting Insulins",
        "atc_class_zh": "長效型胰島素",
        "default_indication": "Diabetes Mellitus",
        "aliases": ["lantus", "insulin glargine", "蘭德仕"],
    },
    {
        "cmdecod": "ATORVASTATIN",
        "atc_code": "C10AA05",
        "atc_class": "HMG CoA Reductase Inhibitors (Statins)",
        "atc_class_zh": "史他汀類降血脂藥",
        "default_indication": "Hyperlipidemia",
        "aliases": ["lipitor", "atorvastatin", "tulip", "立普妥", "妥寧"],
    },
    {
        "cmdecod": "ROSUVASTATIN",
        "atc_code": "C10AA07",
        "atc_class": "HMG CoA Reductase Inhibitors (Statins)",
        "atc_class_zh": "史他汀類降血脂藥",
        "default_indication": "Hyperlipidemia",
        "aliases": ["crestor", "rosuvastatin", "冠脂妥"],
    },
    {
        "cmdecod": "ASPIRIN",
        "atc_code": "B01AC06",
        "atc_class": "Platelet Aggregation Inhibitors",
        "atc_class_zh": "抗血小板劑",
        "default_indication": "Cardiovascular Prophylaxis",
        "aliases": ["bokey", "aspirin", "acetylsalicylic acid", "asa", "伯基", "阿斯匹靈"],
    },
    {
        "cmdecod": "CLOPIDOGREL",
        "atc_code": "B01AC04",
        "atc_class": "Platelet Aggregation Inhibitors",
        "atc_class_zh": "抗血小板劑",
        "default_indication": "Cardiovascular Prophylaxis",
        "aliases": ["plavix", "clopidogrel", "thromboflow", "保栓通", "舒栓寧"],
    },
    {
        "cmdecod": "ESOMEPRAZOLE",
        "atc_code": "A02BC05",
        "atc_class": "Proton Pump Inhibitors (PPIs)",
        "atc_class_zh": "質子幫浦抑制劑（胃藥）",
        "default_indication": "GERD / GI Prophylaxis",
        "aliases": ["nexium", "esomeprazole", "esomep", "耐適恩", "逸潰定"],
    },
    {
        "cmdecod": "PANTOPRAZOLE",
        "atc_code": "A02BC02",
        "atc_class": "Proton Pump Inhibitors (PPIs)",
        "atc_class_zh": "質子幫浦抑制劑（胃藥）",
        "default_indication": "GERD / GI Prophylaxis",
        "aliases": ["pantoloc", "pantoprazole", "保衛康治潰樂", "盼胃樂"],
    },
    {
        "cmdecod": "FAMOTIDINE",
        "atc_code": "A02BA03",
        "atc_class": "H2-Receptor Antagonists",
        "atc_class_zh": "H2 受體阻斷劑（胃藥）",
        "default_indication": "Gastritis / GI Prophylaxis",
        "aliases": ["gaster", "famotidine", "famo", "胃潰寧", "法莫替丁"],
    },
    {
        "cmdecod": "KETOROLAC",
        "atc_code": "M01AB15",
        "atc_class": "NSAIDs (Acetic Acid Derivatives)",
        "atc_class_zh": "非類固醇消炎止痛藥（NSAID）",
        "default_indication": "Acute Pain",
        "aliases": ["ketorolac", "toradol", "ketolac", "keto 30mg", "keto 10mg", "keto inj", "克多羅多克", "克痛"],
    },
    {
        "cmdecod": "IBUPROFEN",
        "atc_code": "M01AE01",
        "atc_class": "NSAIDs (Propionic Acid Derivatives)",
        "atc_class_zh": "非類固醇消炎止痛藥（NSAID）",
        "default_indication": "Pain / Inflammation",
        "aliases": ["ibuprofen", "advil", "purfen", "macsafe", "布洛芬", "普服芬"],
    },
    {
        "cmdecod": "DICLOFENAC",
        "atc_code": "M01AB05",
        "atc_class": "NSAIDs (Acetic Acid Derivatives)",
        "atc_class_zh": "非類固醇消炎止痛藥（NSAID）",
        "default_indication": "Pain / Inflammation",
        "aliases": ["voltaren", "diclofenac", "cataflam", "服他寧", "克他服寧"],
    },
    {
        "cmdecod": "CELECOXIB",
        "atc_code": "M01AH01",
        "atc_class": "COX-2 Selective Inhibitors",
        "atc_class_zh": "COX-2 選擇性消炎止痛藥",
        "default_indication": "Arthritis / Chronic Pain",
        "aliases": ["celebrex", "celecoxib", "希樂葆"],
    },
    {
        "cmdecod": "TRAMADOL",
        "atc_code": "N02AX02",
        "atc_class": "Other Opioids (Analgesics)",
        "atc_class_zh": "中樞型止痛藥（類鴉片）",
        "default_indication": "Moderate to Severe Pain",
        "aliases": ["tramal", "tramadol", "muaction", "舒敏痛", "頓痛停"],
    },
    {
        "cmdecod": "MORPHINE",
        "atc_code": "N02AA01",
        "atc_class": "Natural Opium Alkaloids",
        "atc_class_zh": "鴉片類強效止痛藥",
        "default_indication": "Severe Pain",
        "aliases": ["morphine", "mst", "嗎啡"],
    },
    {
        "cmdecod": "CEFAZOLIN",
        "atc_code": "J01DB04",
        "atc_class": "First-Generation Cephalosporins",
        "atc_class_zh": "第一代頭孢菌素抗生素",
        "default_indication": "Bacterial Infection / Surgical Prophylaxis",
        "aliases": ["cefazolin", "cez", "kefzol", "cefamezin", "賜福樂素", "頭孢唑林"],
    },
    {
        "cmdecod": "AMOXICILLIN / CLAVULANIC ACID",
        "atc_code": "J01CR02",
        "atc_class": "Beta-Lactam Antibacterials, Penicillins",
        "atc_class_zh": "盤尼西林類複方抗生素",
        "default_indication": "Bacterial Infection",
        "aliases": [
            "augmentin", "curam", "soonmelt", "co-amoxiclav",
            "amoxicillin/clavulanate", "amoxicillin / clavulanate",
            "amoxicillin-clavulanate", "amoxicillin clavulanate",
            "amoxicillin/clavulanic acid", "amoxicillin / clavulanic acid",
            "amoxicillin-clavulanic acid", "安滅菌", "諾快寧"
        ],
    },
    {
        "cmdecod": "AMOXICILLIN",
        "atc_code": "J01CA04",
        "atc_class": "Penicillins with Extended Spectrum",
        "atc_class_zh": "廣效型盤尼西林類抗生素",
        "default_indication": "Bacterial Infection",
        "aliases": ["amoxicillin", "amoxil", "安蒙西林"],
    },
    {
        "cmdecod": "PENICILLIN V",
        "atc_code": "J01CE02",
        "atc_class": "Beta-Lactamase Sensitive Penicillins",
        "atc_class_zh": "盤尼西林類抗生素",
        "default_indication": "Bacterial Infection",
        "aliases": ["penicillin v", "phenoxymethylpenicillin"],
    },
    {
        "cmdecod": "LEVOFLOXACIN",
        "atc_code": "J01MA12",
        "atc_class": "Fluoroquinolones",
        "atc_class_zh": "氟喹諾酮類抗生素",
        "default_indication": "Pneumonia / UTI",
        "aliases": ["cravit", "levofloxacin", "可樂必妥"],
    },
    {
        "cmdecod": "AZITHROMYCIN",
        "atc_code": "J01FA10",
        "atc_class": "Macrolides",
        "atc_class_zh": "巨環類抗生素",
        "default_indication": "Respiratory Tract Infection",
        "aliases": ["zithromax", "azithromycin", "日舒"],
    },
    {
        "cmdecod": "ONDANSETRON",
        "atc_code": "A04AA01",
        "atc_class": "Serotonin (5HT3) Antagonists (Antiemetics)",
        "atc_class_zh": "5-HT3 止吐劑",
        "default_indication": "Nausea / Vomiting",
        "aliases": ["zofran", "ondansetron", "setron", "supren", "卓弗蘭", "樞復寧"],
    },
    {
        "cmdecod": "METOCLOPRAMIDE",
        "atc_code": "A03FA01",
        "atc_class": "Propulsives (Antiemetics)",
        "atc_class_zh": "腸胃蠕動促進暨止吐劑",
        "default_indication": "Nausea / Vomiting",
        "aliases": ["primperan", "metoclopramide", "promeran", "胃明朗", "腹寧朗"],
    },
    {
        "cmdecod": "LOPERAMIDE",
        "atc_code": "A07DA03",
        "atc_class": "Antipropulsives (Antidiarrheals)",
        "atc_class_zh": "止瀉劑",
        "default_indication": "Diarrhea",
        "aliases": ["imodium", "loperamide", "loperam", "易蒙停", "肚寧"],
    },
    {
        "cmdecod": "CETIRIZINE",
        "atc_code": "R06AE07",
        "atc_class": "Piperazine Derivatives (Antihistamines)",
        "atc_class_zh": "第二代抗組織胺",
        "default_indication": "Allergic Rhinitis / Skin Rash",
        "aliases": ["zyrtec", "cetirizine", "cetia", "驅異樂", "勝克敏"],
    },
    {
        "cmdecod": "DIPHENHYDRAMINE",
        "atc_code": "R06AA02",
        "atc_class": "Aminoalkyl Ethers (Antihistamines)",
        "atc_class_zh": "第一代抗組織胺",
        "default_indication": "Allergic Reaction / Pre-medication",
        "aliases": ["benadryl", "diphenhydramine", "vena", "衛那", "鹽酸二苯胺明"],
    },
    {
        "cmdecod": "CHLORPHENIRAMINE",
        "atc_code": "R06AB04",
        "atc_class": "Substituted Alkylamines (Antihistamines)",
        "atc_class_zh": "抗組織胺",
        "default_indication": "Allergic Symptoms / Pruritus",
        "aliases": ["chlorpheniramine", "ctm", "piriton", "克敏能"],
    },
    {
        "cmdecod": "DEXAMETHASONE",
        "atc_code": "H02AB02",
        "atc_class": "Glucocorticoids (Corticosteroids)",
        "atc_class_zh": "糖皮質類固醇",
        "default_indication": "Pre-medication / Inflammation",
        "aliases": ["decadron", "dexamethasone", "dexa", "dorison", "地塞米松", "得佳隆"],
    },
    {
        "cmdecod": "METHYLPREDNISOLONE",
        "atc_code": "H02AB04",
        "atc_class": "Glucocorticoids (Corticosteroids)",
        "atc_class_zh": "糖皮質類固醇（注射／口服）",
        "default_indication": "Inflammation / Immunosuppression",
        "aliases": ["methylprednisolone", "solu-medrol", "medrol", "甲基培尼皮質醇"],
    },
    {
        "cmdecod": "PREDNISOLONE",
        "atc_code": "H02AB06",
        "atc_class": "Glucocorticoids (Corticosteroids)",
        "atc_class_zh": "口服類固醇",
        "default_indication": "Inflammation / Allergic Rash",
        "aliases": ["prednisolone", "donison", "compesolon", "普力多寧", "康速龍"],
    },
    {
        "cmdecod": "ZOLPIDEM",
        "atc_code": "N05CF02",
        "atc_class": "Benzodiazepine Related Drugs (Hypnotics)",
        "atc_class_zh": "非苯二氮平類安眠藥",
        "default_indication": "Insomnia",
        "aliases": ["stilnox", "zolpidem", "zoldem", "semi-nax", "使蒂諾斯", "舒眠諾思", "佐沛眠"],
    },
    {
        "cmdecod": "LORAZEPAM",
        "atc_code": "N05BA06",
        "atc_class": "Benzodiazepine Derivatives (Anxiolytics)",
        "atc_class_zh": "苯二氮平類抗焦慮藥",
        "default_indication": "Anxiety / Insomnia",
        "aliases": ["ativan", "lorazepam", "anzepam", "安定文", "安靜錠", "樂穩"],
    },
    {
        "cmdecod": "ALPRAZOLAM",
        "atc_code": "N05BA12",
        "atc_class": "Benzodiazepine Derivatives (Anxiolytics)",
        "atc_class_zh": "苯二氮平類抗焦慮藥",
        "default_indication": "Anxiety",
        "aliases": ["xanax", "alprazolam", "alpraline", "贊安諾", "安柏寧"],
    },
    {
        "cmdecod": "DEXTROMETHORPHAN",
        "atc_code": "R05DA09",
        "atc_class": "Cough Suppressants",
        "atc_class_zh": "鎮咳劑",
        "default_indication": "Cough / URI",
        "aliases": ["medicon", "dextromethorphan", "delcopan", "滅咳康", "右美沙芬"],
    },
    {
        "cmdecod": "ACETYLCYSTEINE",
        "atc_code": "R05CB01",
        "atc_class": "Mucolytics",
        "atc_class_zh": "化痰劑",
        "default_indication": "Productive Cough / Sputum",
        "aliases": ["actein", "fluimucil", "acetylcysteine", "nac", "愛克痰", "富露施"],
    },
    {
        "cmdecod": "GABAPENTIN",
        "atc_code": "N02BF01",
        "atc_class": "Gabapentinoids (Neuropathic Pain)",
        "atc_class_zh": "神經痛治療劑",
        "default_indication": "Neuropathic Pain",
        "aliases": ["neurontin", "gabapentin", "鎮頑癲"],
    },
    {
        "cmdecod": "PREGABALIN",
        "atc_code": "N02BF02",
        "atc_class": "Gabapentinoids (Neuropathic Pain)",
        "atc_class_zh": "神經痛治療劑",
        "default_indication": "Neuropathic Pain",
        "aliases": ["lyrica", "pregabalin", "利瑞卡"],
    },
    {
        "cmdecod": "POTASSIUM CHLORIDE",
        "atc_code": "A12BA01",
        "atc_class": "Potassium Supplements",
        "atc_class_zh": "鉀離子補充劑",
        "default_indication": "Hypokalemia",
        "aliases": ["slow-k", "kcl", "potassium chloride", "氯化鉀", "舒保鉀"],
    },
    {
        "cmdecod": "SALBUTAMOL",
        "atc_code": "R03AC02",
        "atc_class": "Selective Beta-2-Adrenoreceptor Agonists",
        "atc_class_zh": "支氣管擴張劑",
        "default_indication": "Dyspnea / Bronchospasm",
        "aliases": ["ventolin", "salbutamol", "albuterol", "泛得林"],
    },
    {
        "cmdecod": "CALCIUM CARBONATE",
        "atc_code": "A12AA04",
        "atc_class": "Calcium Supplements",
        "atc_class_zh": "鈣質補充劑",
        "default_indication": "Osteoporosis / Calcium Supplementation",
        "aliases": ["caltrate", "calcium carbonate", "caco3", "挺立", "碳酸鈣"],
    },
    {
        "cmdecod": "HYDROXYZINE",
        "atc_code": "N05BB01",
        "atc_class": "Diphenylmethane Derivatives (Antipruritic/Anxiolytic)",
        "atc_class_zh": "止癢抗組織胺",
        "default_indication": "Pruritus / Rash",
        "aliases": ["atarax", "hydroxyzine", "vistorine", "安泰樂", "維泰寧"],
    },
    {
        "cmdecod": "VERAPAMIL",
        "atc_code": "C08DA01",
        "atc_class": "Phenylalkylamine Derivatives (CCB / Antiarrhythmic)",
        "atc_class_zh": "非二氫吡啶類鈣離子阻斷劑（抗心律不整／降壓）",
        "default_indication": "Atrial Fibrillation / Hypertension",
        "aliases": ["verapamil", "isoptin", "心舒平", "維拉帕米"],
    },
    {
        "cmdecod": "DIGOXIN",
        "atc_code": "C01AA05",
        "atc_class": "Digitalis Glycosides (Cardiac Therapy)",
        "atc_class_zh": "強心配醣體（心房顫動／心衰竭）",
        "default_indication": "Atrial Fibrillation / Heart Failure",
        "aliases": ["digoxin", "lanoxin", "毛地黃", "隆我心"],
    },
    {
        "cmdecod": "DOCETAXEL",
        "atc_code": "L01CD02",
        "atc_class": "Taxanes (Antineoplastic Chemotherapy)",
        "atc_class_zh": "紫杉醇類抗癌化療藥（基礎腫瘤治療）",
        "default_indication": "Malignant Neoplasm (Antineoplastic Therapy)",
        "aliases": ["docetaxel", "taxotere", "剋癌易", "歐洲紫杉醇"],
    },
    {
        "cmdecod": "PACLITAXEL",
        "atc_code": "L01CD01",
        "atc_class": "Taxanes (Antineoplastic Chemotherapy)",
        "atc_class_zh": "紫杉醇類抗癌化療藥（基礎腫瘤治療）",
        "default_indication": "Malignant Neoplasm (Antineoplastic Therapy)",
        "aliases": ["paclitaxel", "taxol", "汰癌勝", "太平洋紫杉醇"],
    },
    {
        "cmdecod": "CARBOPLATIN",
        "atc_code": "L01XA02",
        "atc_class": "Platinum Compounds (Antineoplastic Chemotherapy)",
        "atc_class_zh": "鉑金類抗癌化療藥（基礎腫瘤治療）",
        "default_indication": "Malignant Neoplasm (Antineoplastic Therapy)",
        "aliases": ["carboplatin", "paraplatin", "卡鉑"],
    },
    {
        "cmdecod": "CISPLATIN",
        "atc_code": "L01XA01",
        "atc_class": "Platinum Compounds (Antineoplastic Chemotherapy)",
        "atc_class_zh": "鉑金類抗癌化療藥（基礎腫瘤治療）",
        "default_indication": "Malignant Neoplasm (Antineoplastic Therapy)",
        "aliases": ["cisplatin", "platinol", "順鉑"],
    },
    {
        "cmdecod": "WARFARIN",
        "atc_code": "B01AA03",
        "atc_class": "Vitamin K Antagonists (Anticoagulants)",
        "atc_class_zh": "口服抗凝血劑",
        "default_indication": "Atrial Fibrillation / Anticoagulation",
        "aliases": ["warfarin", "coumadin", "cofarin", "可化凝", "華法林"],
    },
    {
        "cmdecod": "LISINOPRIL",
        "atc_code": "C09AA03",
        "atc_class": "ACE Inhibitors, Plain",
        "atc_class_zh": "血管收縮素轉化酶抑制劑（降壓藥）",
        "default_indication": "Hypertension / Heart Failure",
        "aliases": ["lisinopril", "zestril", "prinivil"],
    },
    {
        "cmdecod": "HYDROCHLOROTHIAZIDE",
        "atc_code": "C03AA03",
        "atc_class": "Thiazides, Plain (Diuretics)",
        "atc_class_zh": "噻嗪類利尿劑（降壓藥）",
        "default_indication": "Hypertension / Edema",
        "aliases": ["hydrochlorothiazide", "hctz", "dichlotride"],
    },
    {
        "cmdecod": "SIMVASTATIN",
        "atc_code": "C10AA01",
        "atc_class": "HMG CoA Reductase Inhibitors (Statins)",
        "atc_class_zh": "史他汀類降血脂藥",
        "default_indication": "Hyperlipidemia",
        "aliases": ["simvastatin", "zocor", "素果"],
    },
    {
        "cmdecod": "METOPROLOL",
        "atc_code": "C07AB02",
        "atc_class": "Beta Blocking Agents, Selective",
        "atc_class_zh": "選擇性乙型阻斷劑",
        "default_indication": "Hypertension / Atrial Fibrillation",
        "aliases": ["metoprolol", "betaloc", "lopressor", "舒壓寧"],
    },
    {
        "cmdecod": "ATENOLOL",
        "atc_code": "C07AB03",
        "atc_class": "Beta Blocking Agents, Selective",
        "atc_class_zh": "選擇性乙型阻斷劑",
        "default_indication": "Hypertension / Arrhythmia",
        "aliases": ["atenolol", "tenormin", "天諾敏"],
    },
    {
        "cmdecod": "NAPROXEN",
        "atc_code": "M01AE02",
        "atc_class": "NSAIDs (Propionic Acid Derivatives)",
        "atc_class_zh": "非類固醇消炎止痛藥（NSAID）",
        "default_indication": "Pain / Inflammation",
        "aliases": ["naproxen", "aleve", "naposin", "能百鎮"],
    },
    {
        "cmdecod": "LEVOTHYROXINE",
        "atc_code": "H03AA01",
        "atc_class": "Thyroid Hormones",
        "atc_class_zh": "甲狀腺素補充劑",
        "default_indication": "Hypothyroidism",
        "aliases": ["levothyroxine", "eltroxin", "synthroid", "昂特欣"],
    },
    {
        "cmdecod": "FLUTICASONE",
        "atc_code": "R03BA05",
        "atc_class": "Inhaled Glucocorticoids",
        "atc_class_zh": "吸入性類固醇",
        "default_indication": "Asthma / COPD",
        "aliases": ["fluticasone propionate", "fluticasone", "flixotide", "輔舒酮"],
    },
    {
        "cmdecod": "OXYCODONE",
        "atc_code": "N02AA05",
        "atc_class": "Natural Opium Alkaloids (Opioid Analgesics)",
        "atc_class_zh": "鴉片類止痛藥",
        "default_indication": "Moderate to Severe Pain",
        "aliases": ["oxycodone", "oxycontin"],
    },
    {
        "cmdecod": "PREDNISONE",
        "atc_code": "H02AB07",
        "atc_class": "Glucocorticoids (Corticosteroids)",
        "atc_class_zh": "口服類固醇",
        "default_indication": "Inflammation / Autoimmune",
        "aliases": ["prednisone", "deltasone"],
    },
    {
        "cmdecod": "SERTRALINE",
        "atc_code": "N06AB06",
        "atc_class": "SSRIs (Antidepressants)",
        "atc_class_zh": "選擇性血清素回收抑制劑",
        "default_indication": "Depression / Anxiety",
        "aliases": ["sertraline", "zoloft", "樂復得"],
    },
    {
        "cmdecod": "CLONAZEPAM",
        "atc_code": "N03AE01",
        "atc_class": "Benzodiazepine Derivatives",
        "atc_class_zh": "苯二氮平類抗焦慮／抗癲癇藥",
        "default_indication": "Anxiety / Seizure",
        "aliases": ["clonazepam", "rivotril", "利福全"],
    },
    {
        "cmdecod": "VANCOMYCIN",
        "atc_code": "J01XA01",
        "atc_class": "Glycopeptide Antibacterials",
        "atc_class_zh": "醣肽類抗生素（高警訊靜脈抗生素）",
        "default_indication": "Severe Gram-Positive Infection",
        "aliases": ["vancomycin", "vancocin", "萬古黴素"],
    },
    {
        "cmdecod": "PIPERACILLIN / TAZOBACTAM",
        "atc_code": "J01CR05",
        "atc_class": "Combinations of Penicillins, incl. Beta-Lactamase Inhibitors",
        "atc_class_zh": "廣效複方盤尼西林類抗生素",
        "default_indication": "Severe Bacterial Infection / Sepsis",
        "aliases": [
            "piperacillin/tazobactam", "piperacillin / tazobactam",
            "piperacillin-tazobactam", "tazocin", "zosyn", "特治星"
        ],
    },
    {
        "cmdecod": "KETOCONAZOLE",
        "atc_code": "J02AB02",
        "atc_class": "Imidazole Derivatives (Strong CYP3A4 Inhibitor Antifungal)",
        "atc_class_zh": "唑類抗黴菌藥（強效 CYP3A4 抑制劑）",
        "default_indication": "Fungal Infection",
        "aliases": ["ketoconazole", "nizoral", "克黴樂"],
    },
    {
        "cmdecod": "ITRACONAZOLE",
        "atc_code": "J02AC02",
        "atc_class": "Triazole Derivatives (Strong CYP3A4 Inhibitor Antifungal)",
        "atc_class_zh": "三唑類抗黴菌藥（強效 CYP3A4 抑制劑）",
        "default_indication": "Fungal Infection",
        "aliases": ["itraconazole", "sporanox", "適撲諾"],
    },
    {
        "cmdecod": "CLARITHROMYCIN",
        "atc_code": "J01FA09",
        "atc_class": "Macrolides (Strong CYP3A4 Inhibitor)",
        "atc_class_zh": "巨環類抗生素（強效 CYP3A4 抑制劑）",
        "default_indication": "Bacterial Infection",
        "aliases": ["clarithromycin", "klaricid", "開羅理黴素"],
    },
    {
        "cmdecod": "OXYCODONE / ACETAMINOPHEN",
        "atc_code": "N02AJ17",
        "atc_class": "Opioids in Combination with Non-Opioid Analgesics",
        "atc_class_zh": "鴉片類複方止痛劑",
        "default_indication": "Moderate to Severe Pain",
        "aliases": [
            "percocet", "oxycodone/acetaminophen", "oxycodone / acetaminophen",
            "oxycodone-acetaminophen", "acetaminophen-oxycodone"
        ],
    },
    {
        "cmdecod": "TRAMADOL / ACETAMINOPHEN",
        "atc_code": "N02AJ13",
        "atc_class": "Opioids in Combination with Non-Opioid Analgesics",
        "atc_class_zh": "中樞複方止痛劑",
        "default_indication": "Moderate to Severe Pain",
        "aliases": [
            "ultracet", "tramadol/acetaminophen", "tramadol / acetaminophen",
            "tramadol-acetaminophen", "及通安"
        ],
    },
    {
        "cmdecod": "AMLODIPINE / VALSARTAN",
        "atc_code": "C09DB01",
        "atc_class": "Angiotensin II Receptor Blockers and Calcium Channel Blockers",
        "atc_class_zh": "複方降血壓藥（CCB + ARB）",
        "default_indication": "Hypertension",
        "aliases": [
            "exforge", "amlodipine/valsartan", "amlodipine / valsartan",
            "valsartan/amlodipine", "易安穩"
        ],
    },
    {
        "cmdecod": "SITAGLIPTIN / METFORMIN",
        "atc_code": "A10BD07",
        "atc_class": "Combinations of Oral Blood Glucose Lowering Drugs",
        "atc_class_zh": "複方口服降血糖藥（DPP-4i + Metformin）",
        "default_indication": "Type 2 Diabetes Mellitus",
        "aliases": [
            "janumet", "sitagliptin/metformin", "sitagliptin / metformin",
            "metformin/sitagliptin", "捷糖穩"
        ],
    },
    {
        "cmdecod": "SODIUM CHLORIDE 0.9% (FLUSH / DILUENT)",
        "atc_code": "B05BB01",
        "atc_class": "IV Flush / Diluent (Non-ConMed Exclusion)",
        "atc_class_zh": "靜脈沖管／稀釋液（非 ConMed 排除項）",
        "default_indication": "IV Line Flush / Diluent",
        "is_non_conmed": True,
        "aliases": [
            "normal saline", "0.9% sodium chloride", "0.9% n/s",
            "n/s flush", "sodium chloride 0.9%", "生理食鹽水", "ns flush"
        ],
    },
    {
        "cmdecod": "INVESTIGATIONAL PRODUCT (STUDY DRUG)",
        "atc_code": "STUDY-IP",
        "atc_class": "Clinical Trial Investigational Product (Log in EX, not CM)",
        "atc_class_zh": "本試驗研究用藥（登錄於 EX 表單，非 ConMed）",
        "default_indication": "Protocol Study Treatment",
        "is_non_conmed": True,
        "aliases": ["study drug", "investigational product", "ip-2026", "trial drug", "試驗用藥", "研究用藥"],
    },
]


# Partition alias lists into 3 strict precedence tiers so IV admixtures (e.g., 'Vancomycin in 0.9% Sodium Chloride')
# NEVER get swallowed by flush/diluent exclusions and combo products match before single ingredients.
def _compile_alias_entries(entries: List[Dict]) -> List[Tuple[str, Optional[re.Pattern], Dict]]:
    pairs: List[Tuple[str, Dict]] = []
    for entry in entries:
        for alias in entry["aliases"]:
            pairs.append((alias.lower(), entry))
    pairs.sort(key=lambda x: len(x[0]), reverse=True)
    compiled: List[Tuple[str, Optional[re.Pattern], Dict]] = []
    for alias, entry in pairs:
        if alias.isascii():
            # Guard 'asa' so '5-ASA' / '4-ASA' (Mesalamine) NEVER miscodes as ASPIRIN
            if alias == "asa":
                pat = re.compile(r"(?<![a-z0-9\-])asa(?![a-z0-9])", re.IGNORECASE)
            else:
                pat = re.compile(rf"(?<![a-z0-9]){re.escape(alias)}(?![a-z0-9])", re.IGNORECASE)
            compiled.append((alias, pat, entry))
        else:
            compiled.append((alias, None, entry))
    return compiled


_COMBO_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if not e.get("is_non_conmed") and " / " in e["cmdecod"]]
)
_ACTIVE_SINGLE_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if not e.get("is_non_conmed") and " / " not in e["cmdecod"]]
)
_NON_CONMED_ALIASES = _compile_alias_entries(
    [e for e in DRUG_CATALOG if e.get("is_non_conmed")]
)

_NON_DRUG_SLASH_TOKENS = {
    "n", "s", "ns", "mg", "ml", "mcg", "ug", "gm", "iu", "meq", "mmol", "l",
    "po", "ng", "iv", "im", "sc", "sq", "pr", "sl", "inh", "top", "ophth",
    "tab", "tabs", "tablet", "tablets", "cap", "caps", "capsule", "capsules",
    "inj", "amp", "vial", "soln", "susp", "cream", "oint", "gel", "drops",
    "f", "c", "fc", "sr", "xr", "er", "cr", "dr", "ec", "hcl", "hbr", "na", "k",
    "d5w", "d5ns", "lr", "flush", "diluent", "oral", "normal", "saline",
    "sodium", "chloride", "dextrose", "water", "sterile", "day", "hr", "hrs",
}

_NON_DRUG_HYPHEN_TOKENS = _NON_DRUG_SLASH_TOKENS | {
    "extended", "delayed", "sustained", "controlled", "modified", "immediate",
    "release", "coated", "film", "sugar", "enteric", "slow", "fast", "rapid",
    "long", "short", "acting", "single", "multi", "high", "low", "extra",
    "strength", "dose", "doses", "filled", "prefilled", "ready", "once", "twice",
    "daily", "weekly", "anti", "non", "beta", "alpha", "mono", "poly", "ultra",
    "mini", "micro", "plus", "forte", "max", "free", "pack", "bag", "syringe",
    "infusion", "injection", "solution", "suspension", "shampoo", "lotion",
    "ointment", "patch", "spray", "inhaler", "powder", "elixir", "syrup",
    "potassium", "calcium", "magnesium", "sulfate", "phosphate", "citrate",
    "tartrate", "succinate", "maleate", "mesylate", "fumarate", "besylate",
    "hydrochloride", "monohydrate", "dihydrate", "trihydrate", "anhydrous",
    "sublingual", "chewable", "dispersible", "pediatric", "adult", "iso", "isotonic",
}

_UNMAPPED_COMBO_BRANDS = (
    "脂脈優", "可得安穩", "維妥力", "百穩健",
    "cozaar plus", "cozaar xq", "concor plus", "exforge hct",
    "hyzaar", "sevikar", "caduet", "entresto", "symbicort", "seretide", "advair",
)

_ADMIXTURE_VEHICLE_RE = re.compile(
    r"(?:\b(?:in|with)\b|\+)\s*(?:\d+(?:\.\d+)?%\s*)?(?:sodium\s+chloride|normal\s+saline|n/s|ns\b|d5w|dextrose)",
    re.IGNORECASE,
)

_STANDALONE_DILUENT_RE = re.compile(
    r"^\s*(?:0\.9%\s*)?(?:sodium\s+chloride|normal\s+saline|n/s|ns|生理食鹽水)(?:\s*0\.9%)?"
    r"(?:[\s,\-/()]*(?:flush|diluent|iv|injection|lock|bag|amp|ampoule|vial|syringe|solution|soln|iso|isotonic|\d+(?:\.\d+)?\s*(?:ml|l|cc|%|mg)))*[\s)]*$",
    re.IGNORECASE,
)

_LARGE_VOLUME_FLUID_RE = re.compile(r"\b(?:[5-9]\d{2}|\d{4,})\s*ml\b|\b[1-9](?:\.\d+)?\s*l\b", re.IGNORECASE)

_OPHTHALMIC_OTIC_RE = re.compile(r"\b(?:eye|ophth|ophthalmic|ear|otic|eye\s+drops?|ear\s+drops?)\b|眼藥水|點眼|耳滴劑", re.IGNORECASE)
_TOPICAL_FORM_RE = re.compile(r"\b(?:cream|shampoo|gel|foam|lotion|oint|ointment|topical|scalp)\b|洗髮|藥膏|乳膏|凝膠|外用", re.IGNORECASE)
_OPHTHALMIC_ROUTES = {"OPHTH", "OPHTHALMIC", "OU", "OD", "OS", "EYE", "OTIC", "EAR", "AU", "AD", "AS"}
_TOPICAL_ROUTES = {"TOP", "TOPICAL", "TP", "SKIN", "DERM", "EXT"}
_SYSTEMIC_ROUTES = {"PO", "ORAL", "NG", "PO/NG", "IV", "IVPB", "IV DRIP", "IV PUSH", "INTRAVENOUS", "IM", "SC", "SQ"}


def _is_unmapped_combination_drug(lower_name: str) -> bool:
    """Detect unmapped fixed-dose combo strings while NEVER blocking solo Hydrochlorothiazide/HCTZ!"""
    # 1. Explicit unmapped fixed-dose brand names & 'Co-' prefix combos (e.g., 'Co-Diovan', 'Cozaar Plus', '脂脈優')
    for brand in _UNMAPPED_COMBO_BRANDS:
        if brand.isascii():
            if re.search(rf"(?<![a-z0-9]){re.escape(brand)}(?![a-z0-9])", lower_name):
                return True
        elif brand in lower_name:
            return True
    if re.search(r"(?<![a-z])co-[a-z]{3,}", lower_name):
        return True

    # 2. HCT/HCTZ combo ONLY when co-occurring with another real drug word (NEVER block solo HCTZ/Hydrochlorothiazide!)
    if re.search(r"\b(?:hct|hctz|hydrochlorothiazide)\b", lower_name):
        other_tokens = [
            tok for tok in re.findall(r"[a-z]{3,}", lower_name)
            if tok not in _NON_DRUG_HYPHEN_TOKENS and tok not in ("hct", "hctz", "hydrochlorothiazide", "dichlotride")
        ]
        if other_tokens:
            return True

    # 3. Strip inline strengths (e.g., 'Oxycodone 5mg / Acetaminophen 325mg' -> 'oxycodone / acetaminophen')
    cleaned = _ADMIXTURE_VEHICLE_RE.sub("", lower_name)
    cleaned_no_dose = re.sub(
        r"\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned_no_dose = re.sub(r"\s+", " ", cleaned_no_dose)

    # Slash / plus combos between two active alphabetic drug tokens
    for m in re.finditer(r"([a-z]{3,})\s*(?:/|\+)\s*([a-z]{3,})", cleaned_no_dose):
        left, right = m.group(1), m.group(2)
        if left not in _NON_DRUG_SLASH_TOKENS and right not in _NON_DRUG_SLASH_TOKENS:
            return True

    # Hyphenated two-drug combos (e.g., 'Acetaminophen-Hydrocodone', 'Fluticasone-Salmeterol', 'Ticarcillin-Clavulanate')
    for m in re.finditer(r"(?<![a-z])([a-z]{4,})-([a-z]{4,})(?![a-z])", cleaned):
        left, right = m.group(1), m.group(2)
        if left not in _NON_DRUG_HYPHEN_TOKENS and right not in _NON_DRUG_HYPHEN_TOKENS:
            return True

    return False


FREQ_TO_DAILY = {
    "TIDAC+HS": 4.0,
    "TIDPC+HS": 4.0,
    "AC+HS": 4.0,
    "PC+HS": 4.0,
    "QIDAC": 4.0,
    "QIDPC": 4.0,
    "QID": 4.0,
    "Q6H": 4.0,
    "TIDAC": 3.0,
    "TIDPC": 3.0,
    "TID": 3.0,
    "Q8H": 3.0,
    "BIDAC": 2.0,
    "BIDPC": 2.0,
    "BID": 2.0,
    "Q12H": 2.0,
    "QDAC": 1.0,
    "QDPC": 1.0,
    "QD": 1.0,
    "QDAY": 1.0,
    "DAILY": 1.0,
    "QHS": 1.0,
    "HS": 1.0,
    "QAM": 1.0,
    "QPM": 1.0,
    "Q24H": 1.0,
    "Q4H": 6.0,
    "Q3H": 8.0,
    "Q2H": 12.0,
    "QOD": 0.5,
    "Q48H": 0.5,
    "Q3D": 1.0 / 3.0,
    "Q72H": 1.0 / 3.0,
    "TIW": 3.0 / 7.0,
    "MWF": 3.0 / 7.0,
    "BIW": 2.0 / 7.0,
    "QW": 1.0 / 7.0,
    "Q2W": 1.0 / 14.0,
    "Q3W": 1.0 / 21.0,
    "Q4W": 1.0 / 28.0,
    "OD": 1.0,
    "STAT": 1.0,
    "ST": 1.0,
    "ONCE": 1.0,
    "NOW": 1.0,
}


def _match_tier(
    lower_name: str, tier: List[Tuple[str, Optional[re.Pattern], Dict]]
) -> Optional[Tuple[str, Dict]]:
    for alias, pat, entry in tier:
        matched = bool(pat.search(lower_name)) if pat is not None else (alias in lower_name)
        if matched:
            return alias, entry
    return None


def standardize_drug(raw_name: str, route: str = "") -> Dict:
    """
    Map raw Taiwan hospital drug order name (CMTRT) to standardized generic name (CMDECOD)
    and WHO ATC code, while strictly preserving original raw_name as cmtrt.
    Three-phase safety precedence:
      1. Multi-ingredient combo catalog entries
      1.5. Unmapped fixed-dose combo guard (never drop 2nd active ingredient, never block solo HCTZ!)
      2. Active single-ingredient catalog entries (route-aware ophthalmic/topical ATC refinement)
      3. Non-ConMed exclusions (STUDY-IP or standalone flush/diluent only — never delete IV admixtures or >=500mL fluids!)
    """
    raw_clean = (raw_name or "").strip()
    lower_name = raw_clean.lower()
    route_upper = (route or "").strip().upper()

    def _build_hit(alias: str, entry: Dict) -> Dict:
        atc_code = entry["atc_code"]
        atc_class = entry["atc_class"]
        atc_class_zh = entry["atc_class_zh"]
        # Route/formulation-aware ATC refinement for ophthalmic/otic steroids (guard against 'Oral Drops'!)
        if entry["cmdecod"] == "DEXAMETHASONE":
            is_ophth_route = route_upper in _OPHTHALMIC_ROUTES
            is_ophth_name = bool(_OPHTHALMIC_OTIC_RE.search(lower_name)) and ("oral" not in lower_name) and (route_upper not in _SYSTEMIC_ROUTES)
            if is_ophth_route or is_ophth_name:
                atc_code = "S01BA01"
                atc_class = "Ophthalmological Corticosteroids"
                atc_class_zh = "眼科／耳科局部類固醇"
        # Route/formulation-aware ATC refinement for topical Ketoconazole (NEVER flag shampoo/cream as systemic CYP3A4i!)
        elif entry["cmdecod"] == "KETOCONAZOLE":
            is_top_route = route_upper in _TOPICAL_ROUTES
            is_top_name = bool(_TOPICAL_FORM_RE.search(lower_name)) and (route_upper not in _SYSTEMIC_ROUTES)
            if is_top_route or is_top_name:
                atc_code = "D01AC08"
                atc_class = "Imidazole Derivatives (Topical Antifungal — Non-Systemic)"
                atc_class_zh = "外用唑類抗黴菌藥（非全身性）"
        return {
            "cmtrt": raw_clean,
            "cmdecod": entry["cmdecod"],
            "atc_code": atc_code,
            "atc_class": atc_class,
            "atc_class_zh": atc_class_zh,
            "matched_alias": alias,
            "mapping_confidence": 0.99 if alias == entry["cmdecod"].lower() else 0.96,
            "is_mapped": True,
            "is_non_conmed": bool(entry.get("is_non_conmed", False)),
        }

    # Phase 1: Dedicated multi-ingredient combo entries (check raw AND strength-stripped form for 'Oxycodone 5mg / Acetaminophen 325mg')
    combo_hit = _match_tier(lower_name, _COMBO_ALIASES)
    if not combo_hit and ("/" in lower_name or "+" in lower_name):
        stripped_for_combo = re.sub(
            r"\b(?:\d+(?:\.\d+)?|\.\d+)\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)\b",
            " ",
            lower_name,
            flags=re.IGNORECASE,
        )
        stripped_for_combo = re.sub(r"\s+", " ", stripped_for_combo)
        combo_hit = _match_tier(stripped_for_combo, _COMBO_ALIASES)
    if combo_hit:
        return _build_hit(*combo_hit)

    # Phase 1.5: Unmapped fixed-dose combo guard — never silently drop 2nd active ingredient
    is_unmapped_combo = _is_unmapped_combination_drug(lower_name)

    # Phase 2: Active single-ingredient drugs (checked BEFORE flush/diluent so IV admixtures are never deleted)
    if not is_unmapped_combo:
        active_hit = _match_tier(lower_name, _ACTIVE_SINGLE_ALIASES)
        if active_hit:
            return _build_hit(*active_hit)

    # Phase 3: Non-ConMed exclusions (Study IP always; saline ONLY if standalone flush/small diluent, never IV admixture or >=500mL fluid!)
    non_cm_hit = _match_tier(lower_name, _NON_CONMED_ALIASES)
    if non_cm_hit:
        alias, entry = non_cm_hit
        if entry["atc_code"] == "STUDY-IP":
            return _build_hit(alias, entry)
        if (
            not _ADMIXTURE_VEHICLE_RE.search(lower_name)
            and _STANDALONE_DILUENT_RE.match(lower_name)
            and not _LARGE_VOLUME_FLUID_RE.search(lower_name)
        ):
            return _build_hit(alias, entry)

    # Phase 4: Clean fallback normalization (strip strength + standalone dosage form words + dangling punctuation)
    stripped = re.sub(
        r"(?<![a-z0-9])(?:\d+(?:\.\d+)?|\.\d+)(?:/(?:\d+(?:\.\d+)?|\.\d+))?\s*(?:mg|mcg|ug|µg|μg|g|gm|ml|l|iu|meq|mmol|%)(?![a-z0-9])",
        "",
        raw_clean,
        flags=re.IGNORECASE,
    )
    stripped = re.sub(
        r"(?<![a-z0-9])(?:tab|tabs|tablet|tablets|cap|caps|capsule|capsules|amp|ampoule|vial|inj|injection|"
        r"syrup|susp|suspension|soln|solution|oral|ivpb|iv|po|f\.c\.|f\.c|fc|s\.r\.|s\.r|sr|x\.r\.|x\.r|xr|e\.r\.|e\.r|er)(?![a-z0-9])",
        "",
        stripped,
        flags=re.IGNORECASE,
    )
    stripped = re.sub(r"\(\s*\)", "", stripped)
    stripped = re.sub(r"\s+", " ", stripped).strip(" .- /()")
    fallback_decod = (stripped or raw_clean).upper()

    return {
        "cmtrt": raw_clean,
        "cmdecod": fallback_decod,
        "atc_code": "UNMAPPED",
        "atc_class": (
            "Unmapped Combination Product (Manual WHO Drug Coding Required)"
            if is_unmapped_combo
            else "Unmapped Formulary Item (Requires Manual WHO Drug Coding)"
        ),
        "atc_class_zh": (
            "未收錄複方藥品（需人工拆分／WHO Drug 編碼）"
            if is_unmapped_combo
            else "未收錄院內品項（需人工 WHO Drug 編碼）"
        ),
        "matched_alias": None,
        "mapping_confidence": 0.50,
        "is_mapped": False,
        "is_non_conmed": False,
    }


def parse_dose(dose_str: str) -> Tuple[Optional[float], str]:
    """
    Parse numeric dose value and normalized unit from strings like:
    '500 mg', '1,000 mg', '.5 mg', '1/2 tab', '1/2 顆', '1/2 tablets', '50 µg', '5-10 mg',
    '5 to 10 mg', '5～10 mg', '500/125 mg', '875 mg/125 mg', '1 g/100 mL'.
    """
    if not dose_str:
        return None, ""
    cleaned = str(dose_str).strip().replace(",", "")

    # 1. Dosage-form fraction FIRST (no trailing \b after CJK/# so Python & JS match 100% identically!)
    m_frac = re.match(
        r"^\s*(\d+)\s*/\s*(\d+)\s*(tablets?|tabs?|capsules?|caps?|pills?|pcs?|vials?|amps?|#|顆|粒|錠)(?![a-zA-Z])",
        cleaned,
        re.IGNORECASE,
    )
    if m_frac and float(m_frac.group(2)) > 0:
        num, den = float(m_frac.group(1)), float(m_frac.group(2))
        raw_u = m_frac.group(3).lower()
        norm_u = {
            "tablet": "tab", "tablets": "tab", "tabs": "tab",
            "capsule": "cap", "capsules": "cap", "caps": "cap",
            "pills": "pill", "vials": "vial", "amps": "amp",
        }.get(raw_u, raw_u)
        return round(num / den, 6), norm_u

    # 2. Concentration with explicit numeric denominator (e.g., '1 g/100 mL', '250 mg/5 mL')
    m_conc = re.search(
        r"((?:\d+(?:\.\d+)?|\.\d+))\s*(mg|mcg|ug|µg|μg|g|gm|iu|meq|mmol)\s*/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*(ml|l)\b",
        cleaned,
        re.IGNORECASE,
    )
    if m_conc:
        val = float(m_conc.group(1))
        num_u = m_conc.group(2).lower()
        den_v = m_conc.group(3)
        den_u = m_conc.group(4).lower()
        if num_u in ("g", "gm"):
            val, num_u = round(val * 1000.0, 6), "mg"
        elif num_u in ("mcg", "ug", "µg", "μg"):
            val, num_u = round(val / 1000.0, 6), "mg"
        return val, f"{num_u}/{den_v}{den_u}"

    # 3. Range dose (supports '5-10 mg', '5–10 mg', '5～10 mg', '5 mg - 10 mg', '5 to 10 mg')
    m_range = re.search(
        r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?(?:[-~–—～]|\bto\b)\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?",
        cleaned,
        re.IGNORECASE,
    )
    if m_range:
        val = float(m_range.group(2))
        unit = (m_range.group(3) or "").lower()
    else:
        # 4. Combo dose (supports '500/125 mg' AND '875 mg/125 mg')
        m_combo = re.search(
            r"((?:\d+(?:\.\d+)?|\.\d+))\s*(?:[a-zA-Z%µμ]+\s*)?/\s*((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+)",
            cleaned,
        )
        if m_combo:
            val = float(m_combo.group(1))
            unit = m_combo.group(3).lower()
        else:
            m = re.search(r"((?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%µμ]+(?:/[a-zA-Z]+)?)?", cleaned)
            if not m:
                return None, cleaned.lower()
            val = float(m.group(1))
            unit = (m.group(2) or "").lower()
            if unit == "to":
                unit = ""

    if unit in ("g", "gm", "gram", "grams"):
        return round(val * 1000.0, 6), "mg"
    if unit in ("mcg", "ug", "µg", "μg"):
        return round(val / 1000.0, 6), "mg"
    return val, unit


def parse_frequency(freq_str: str) -> Dict:
    """
    Parse frequency string, extracting PRN/STAT flags and daily multiplier.
    Guards chronic 'ONCE DAILY'/'ONCE WEEKLY'/'1X/DAY'/'TWICE DAILY' and 'STAT THEN Q8H'
    from being misclassified as 1-day STAT!
    """
    raw = (freq_str or "").strip().upper()
    is_prn = ("PRN" in raw) or ("必要" in raw) or ("AS NEEDED" in raw)

    base_code = "UNKNOWN"
    daily_mult: Optional[float] = None
    is_chronic_phrase = False

    # 1. Explicit multi-word / bilingual standing frequencies FIRST (so 'ONCE DAILY' is NEVER truncated to STAT!)
    if re.search(r"\b(?:ONCE\s+(?:A\s+)?DAY|ONCE\s+DAILY|1X\s*/\s*D(?:AY)?|1X\s+DAILY)\b", raw) or "每日一次" in raw or "一天一次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QD", 1.0, True
    elif re.search(r"\b(?:ONCE\s+(?:A\s+)?WEEK|ONCE\s+WEEKLY|1X\s*/\s*W(?:K|EEK)?|1X\s+WEEKLY)\b", raw) or "每週一次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QW", round(1.0 / 7.0, 4), True
    elif re.search(r"\b(?:TWICE\s+(?:A\s+)?DAY|TWICE\s+DAILY|2X\s*/\s*D(?:AY)?|2X\s+DAILY)\b", raw) or "每日兩次" in raw or "每日二次" in raw or "一天兩次" in raw:
        base_code, daily_mult, is_chronic_phrase = "BID", 2.0, True
    elif re.search(r"\b(?:THREE\s+TIMES\s+(?:A\s+)?DAY|THREE\s+TIMES\s+DAILY|3X\s*/\s*D(?:AY)?|3X\s+DAILY)\b", raw) or "每日三次" in raw or "一天三次" in raw:
        base_code, daily_mult, is_chronic_phrase = "TID", 3.0, True
    elif re.search(r"\b(?:FOUR\s+TIMES\s+(?:A\s+)?DAY|FOUR\s+TIMES\s+DAILY|4X\s*/\s*D(?:AY)?|4X\s+DAILY)\b", raw) or "每日四次" in raw or "一天四次" in raw:
        base_code, daily_mult, is_chronic_phrase = "QID", 4.0, True
    elif "每週一三五" in raw or re.search(r"(?<![A-Z0-9])M-W-F(?![A-Z0-9])", raw):
        base_code, daily_mult, is_chronic_phrase = "TIW", round(3.0 / 7.0, 4), True
    elif "EVERY OTHER DAY" in raw:
        base_code, daily_mult, is_chronic_phrase = "QOD", 0.5, True
    else:
        # Check explicit Q\d+H FIRST so '1 DROP OD Q4H' maps to Q4H (6/d), not OD (1/d)!
        m_qh = re.search(r"(?<![A-Z0-9])Q(\d+)(?:-\d+)?H(?![A-Z0-9])", raw)
        if m_qh:
            hrs = max(int(m_qh.group(1)), 1)
            base_code = f"Q{hrs}H"
            daily_mult = round(24.0 / hrs, 4)
        else:
            for code, mult in FREQ_TO_DAILY.items():
                if code in ("STAT", "ST", "ONCE", "NOW"):
                    continue
                if re.search(rf"(?<![A-Z0-9]){re.escape(code)}(?![A-Z0-9])", raw):
                    base_code = "QID" if code in ("TIDAC+HS", "TIDPC+HS", "AC+HS", "PC+HS", "QIDAC", "QIDPC") else (
                        "TID" if code in ("TIDAC", "TIDPC") else (
                            "BID" if code in ("BIDAC", "BIDPC") else (
                                "QD" if code in ("QDAC", "QDPC", "QDAY", "DAILY") else (
                                    "TIW" if code == "MWF" else code
                                )
                            )
                        )
                    )
                    daily_mult = mult
                    break

    # 2. STAT detection ONLY when NOT a chronic standing phrase and NOT 'STAT THEN Q8H' / '1ST DOSE STAT'
    has_standing_schedule = (base_code != "UNKNOWN") and (
        is_chronic_phrase
        or bool(re.search(r"\b(?:THEN|FOLLOWED\s+BY|1ST\s+DOSE|FIRST\s+DOSE|LOADING)\b", raw))
        or bool(re.search(r"\bX1\s*DAY\b", raw))
    )
    is_stat = (not has_standing_schedule) and (
        bool(re.search(r"(?<![A-Z0-9])(STAT|ST|ONCE|NOW|X1|1X)(?![A-Z0-9])", raw))
        or ("單次" in raw)
        or ("立即" in raw)
    )

    if is_stat:
        base_code = "STAT"
        daily_mult = 1.0
    elif is_prn and base_code == "UNKNOWN":
        base_code = "PRN"
        daily_mult = None

    return {
        "raw": freq_str,
        "base_code": base_code,
        "daily_multiplier": daily_mult,
        "is_prn": is_prn,
        "is_stat": is_stat,
    }


def export_dictionary_json(output_path: str) -> None:
    """Export single-source-of-truth drug dictionary JSON for frontend TypeScript engine."""
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(DRUG_CATALOG, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    out = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "web",
        "src",
        "data",
        "drugDictionary.json",
    )
    export_dictionary_json(out)
    print(f"Exported {len(DRUG_CATALOG)} standardized drug entries to {out}")
