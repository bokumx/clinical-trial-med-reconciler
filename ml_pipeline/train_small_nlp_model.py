"""
Lightweight Bilingual (Traditional Chinese + English) Clinical NLP Small Model Trainer.

Trains two compact scikit-learn models on synthetic Taiwan clinical trial EHR progress/ER/OPD notes:
  1. Indication (CMINDC) Classifier (10 common clinical trial concomitant medication indications)
  2. AE / MH / Prophylaxis Linkage Classifier (combines bilingual clinical text + temporal Trial Day 1 cue)

Architecture choice for NTU BEBI & Browser Deployment:
  Uses character n-gram TF-IDF (char_wb, n=2..4) + L2-regularized Multinomial Logistic Regression.
  Why char_wb? Taiwan hospital notes mix unsegmented Traditional Chinese and English medical abbreviations
  (e.g., "因收縮壓升高至168 mmHg，調整Norvasc劑量", "post-infusion Grade 1 skin rash").
  Character n-grams require zero heavy Chinese segmentation dictionaries and export to a <500 KB JSON
  for exact, zero-API-key, 100% client-side browser inference with zero patient data leaving the device.
"""

from collections import Counter
import json
import math
import os
import random
import re
from typing import Dict, List, Tuple

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, precision_score, recall_score
from sklearn.model_selection import StratifiedKFold, train_test_split


RANDOM_SEED = 42


# ---------------------------------------------------------------------------
# 1. Curated Synthetic Bilingual Taiwan Hospital Clinical Note Corpus
# ---------------------------------------------------------------------------

INDICATION_TEMPLATES: Dict[str, List[str]] = {
    "Hypertension": [
        "既往高血壓病史多年，門診規律追蹤血壓，續開降壓藥控制。",
        "History of essential hypertension (HTN), stable BP 128/78 mmHg, continue antihypertensive.",
        "今日門診量測收縮壓偏高至 166/94 mmHg，主訴輕微頭暈，將原降壓藥劑量由 5mg 調升為 10mg。",
        "Elevated blood pressure 158/92 mmHg noted at Week 4 trial visit; uptitrate Amlodipine dose.",
        "慢性高血壓控制良好，因病人即將出國探親提前 7 天回診續領慢箋。",
        "Chronic HTN on Norvasc 5mg QD; patient requested early refill due to upcoming travel.",
        "高血壓病史 8 年，合併使用 ARB 類降壓藥物穩定血壓。",
        "Routine cardiology OPD follow-up for hypertension; renew Cozaar 50mg QD for 28 days.",
        "入院後持續監測血壓偏高，病房續開原門診降壓用藥。",
        "Hypertension flare post-enrollment, BP 162/96 mmHg, initiated Bisoprolol for BP control.",
        "病人有高血壓既往史，居家血壓約 135/85 mmHg，持續服藥未間斷。",
        "HTN well controlled on Valsartan; early visit 5 days prior to run-out due to holiday.",
        "血壓控制不佳，門診評估後調整高血壓處方頻次。",
        "Long-standing hypertension; continue baseline antihypertensive regimen per protocol.",
        "收縮壓持續大於 150 mmHg，醫師評估為試驗期間新發生之高血壓，加開降壓藥。",
        "Post-treatment Grade 2 hypertension observed; started Amlodipine 5mg QD.",
    ],
    "Type 2 Diabetes Mellitus": [
        "第二型糖尿病既往史，HbA1c 6.8%，續開 Glucophage 控制血糖。",
        "History of Type 2 diabetes mellitus (T2DM); fasting glucose 118 mg/dL, continue Metformin.",
        "糖尿病控制尚可，病人因連假提前 6 天回新陳代謝科門診領取降血糖慢箋。",
        "T2DM stable on Empagliflozin 10mg QD; early refill requested before Lunar New Year.",
        "空腹血糖上升至 172 mg/dL，門診評估後將 Metformin 由每日一次調升為每日兩次。",
        "Suboptimal glycemic control (HbA1c 7.9%); titrate Metformin from 500mg QD to 500mg BID.",
        "糖尿病病史 10 年，長期施打長效胰島素蘭德仕控制血糖。",
        "Baseline diabetes mellitus managed with Sitagliptin 100mg QD; continue without change.",
        "住院期間血糖偏高，病房延續原門診降血糖藥物處方。",
        "Chronic T2DM, no hypoglycemia episodes reported; refill 28-day oral hypoglycemic supply.",
        "糖化血色素控制穩定，門診續領庫魯化 500mg 早晚飯後服用。",
        "Hyperglycemia noted during steroid course; add oral antidiabetic support.",
        "既有糖尿病史，每三個月抽血追蹤血糖與腎功能，持續口服降血糖藥。",
        "Endocrinology clinic note: T2DM on Jardiance, patient returned 4 days early for refill.",
        "飯後血糖偏高，調整降血糖藥劑量並衛教飲食控制。",
        "Known DM type 2 prior to ICF signing; maintain baseline diabetic medication.",
    ],
    "Fever / Pyrexia": [
        "急診主訴發燒 38.6 度併畏寒，給予普拿疼退燒並抽血檢查。",
        "Presented to ER with fever up to 38.8 C and chills; given Panadol 500mg PO.",
        "試驗給藥後第 2 天出現低度發燒 38.2 度，給予口服退燒藥觀察。",
        "Post-infusion pyrexia (BT 38.4 C) developed after Cycle 1 Day 1; treated with Acetaminophen.",
        "急診已先開立退燒止痛藥，收治病房後由病房改開 Scanol 500mg QID 繼續退燒觀察。",
        "Admitted from ER for febrile episode; switched ER Panadol to inpatient Scanol order.",
        "住院期間體溫回升至 38.5 度，必要時給予 PRN 退燒錠。",
        "Intermittent fever during hospitalization; Acetaminophen 500mg Q6H PRN for BT > 38 C.",
        "發燒合併肌肉痠痛，急診給予口服乙醯胺酚退燒處理。",
        "New onset fever 38.3 C noted during study visit; prescribed antipyretic for symptom relief.",
        "化療/試驗藥物輸注後輕微發熱，給予解熱鎮痛劑後體溫降至 37.1 度。",
        "Febrile reaction Grade 1; managed with Acetaminophen PO, symptoms resolved in 24h.",
        "病人昨晚開始發燒至 38.7 度，無明顯咳嗽，先開立力停疼退燒。",
        "Acute pyrexia in ER; started antipyretic therapy and continued on ward admission.",
        "術後微燒 38.1 度，給予退燒藥並追蹤白血球數值。",
        "Fever workup negative; symptomatic antipyretic treatment with Paracetamol.",
    ],
    "Acute Pain / Analgesia": [
        "急診主訴劇烈腰痛疼痛指數 7 分，靜脈注射 Keto 30mg STAT 止痛。",
        "ER visit for acute severe lower back pain (VAS 7/10); Ketorolac 30mg IV STAT given.",
        "術後傷口疼痛，病房開立 Tramadol 止痛藥並輔以 PRN 止痛針。",
        "Post-operative incisional pain; prescribed scheduled analgesic plus rescue PRN pain med.",
        "關節炎舊疾復發造成膝蓋疼痛，門診開立希樂葆消炎止痛。",
        "Chronic osteoarthritis knee pain flare; started Celecoxib 200mg QD.",
        "試驗期間跌倒導致右肩挫傷疼痛，急診給予 NSAID 止痛藥緩解。",
        "Acute musculoskeletal pain after fall; Ibuprofen 400mg TID prescribed.",
        "頭痛劇烈影響睡眠，給予口服止痛藥必要時服用。",
        "Tension headache Grade 1 during Cycle 2; took Acetaminophen PRN for analgesia.",
        "切片檢查後局部痠痛，開立三天口服消炎止痛藥。",
        "Post-biopsy site tenderness; short course of Diclofenac for pain control.",
        "急診單次施打止痛針劑後疼痛緩解，上病房改開口服常規止痛藥。",
        "Breakthrough cancer pain; Morphine PRN ordered alongside baseline analgesic.",
        "神經抽痛不適，神經科門診開立 Gabapentin 緩解神經痛。",
        "Peripheral neuropathy pain Grade 2; initiated Pregabalin 75mg BID.",
    ],
    "Bacterial Infection": [
        "急診診斷泌尿道感染合併發燒，先開立 Augmentin，上病房後改由病房續開 Curam 抗生素。",
        "ER diagnosed acute UTI; initiated Amoxicillin/Clavulanate, transitioned to ward antibiotic order.",
        "胸部 X 光顯示右下肺葉浸潤疑似社區型肺炎，開立 Cravit 500mg 抗生素治療 7 天。",
        "Community-acquired pneumonia on CXR; started Levofloxacin 500mg QD for 7 days.",
        "傷口紅腫化膿疑蜂窩性組織炎，急診施打 Cefazolin 抗生素後收入病房繼續治療。",
        "Cellulitis of right lower leg; IV Cefazolin initiated in ER and continued inpatient.",
        "牙齦發炎感染腫痛，門診開立安滅菌口服抗生素五天療程。",
        "Acute bacterial sinusitis with purulent discharge; prescribed Augmentin 1g BID.",
        "手術前預防性給予 Cefazolin 1g IV 單次施打以降低術後感染風險。",
        "Surgical prophylaxis prior to port-A implantation; single dose Cefazolin IV STAT.",
        "上呼吸道合併細菌性支氣管炎，開立 Azithromycin 日舒三天療程。",
        "Suspected bacterial gastroenteritis/respiratory infection; antibiotic course started.",
        "住院期間發生導管相關局部感染，感染科會診建議使用頭孢菌素抗生素。",
        "Bacterial infection confirmed on urine culture; completed 7-day antibiotic regimen.",
        "急診開立口服抗生素後因發燒不退收住院，病房重新開立同成分抗生素。",
        "Acute tonsillitis with exudate; started oral Amoxicillin/Clavulanic acid.",
    ],
    "GERD / GI Prophylaxis": [
        "胃食道逆流既往史，長期於腸胃科領取耐適恩 Nexium 40mg 控制胃酸。",
        "History of GERD and peptic ulcer; chronic Esomeprazole 40mg QD, early refill 5 days prior.",
        "因同時使用類固醇與消炎止痛藥，預防性加開胃藥 Pantoprazole 保護胃黏膜。",
        "GI prophylaxis initiated alongside high-dose corticosteroid therapy; Pantoloc 40mg QD.",
        "試驗期間主訴上腹悶痛與胃酸逆流，門診加開 Famotidine 20mg BID 緩解症狀。",
        "New onset dyspepsia and heartburn; started Gaster 20mg BID.",
        "胃潰瘍病史，病人提早回診拿取質子幫浦抑制劑慢箋。",
        "Chronic gastritis; continue PPI Esomeprazole daily before breakfast.",
        "住院期間預防壓力性潰瘍，病房開立胃藥耐適恩。",
        "Epigastric discomfort after trial drug dosing; prescribed oral PPI for gastroprotection.",
        "長期反覆胃酸逆流火燒心，持續使用盼胃樂控制良好。",
        "Stress ulcer prophylaxis during inpatient stay; Famotidine 20mg BID.",
        "上腹灼熱感加劇，腸胃科調整胃藥處方。",
        "Baseline GERD prior to study enrollment; maintain daily PPI regimen.",
        "為預防 NSAID 引起之胃部不適，併用胃潰寧保護腸胃道。",
        "Mild gastritis symptoms reported at Week 6; started Esomeprazole.",
    ],
    "Nausea / Vomiting": [
        "試驗藥物輸注前 30 分鐘預防性給予 Ondansetron 8mg IV 止吐。",
        "Pre-medication prior to study drug infusion: Zofran 8mg IV for CINV prophylaxis.",
        "給藥後出現噁心想吐，開立胃明朗 Primperan 口服止吐。",
        "Post-treatment nausea and vomiting; prescribed Metoclopramide 10mg TID PRN.",
        "急診主訴反覆嘔吐與噁心，給予靜脈止吐針劑後症狀改善。",
        "Acute gastroenteritis with emesis in ER; Ondansetron IV STAT administered.",
        "治療週期第二天輕微噁心食慾不振，必要時服用止吐藥。",
        "Mild nausea attributed to study medication; managed with Setron PO.",
        "術後噁心嘔吐，病房開立止吐劑緩解不適。",
        "Prophylactic antiemetic protocol before Cycle 2 infusion.",
        "病人反映飯後噁心反胃，門診開立腹寧朗三天份。",
        "Antiemetic rescue for Grade 2 vomiting following infusion.",
        "預防化療相關噁心嘔吐，常規給予 5-HT3 拮抗劑。",
        "Breakthrough nausea at home; patient took Metoclopramide PRN.",
        "腸胃不適伴隨兩次嘔吐，急診給予止吐處理。",
        "Study procedure pre-med antiemetic given per protocol.",
    ],
    "Allergic Reaction / Skin Rash": [
        "輸注試驗藥物後手臂出現紅疹搔癢，開立 Cetirizine 抗組織胺止癢。",
        "Maculopapular skin rash with pruritus developed on Day 5; started Zyrtec 10mg QD.",
        "輸注前常規預防過敏反應：給予 Diphenhydramine 與 Dexamethasone。",
        "Pre-infusion prophylaxis to prevent hypersensitivity: Benadryl 25mg + Dexa 4mg.",
        "季節性過敏性鼻炎既往史，長期備用驅異樂抗組織胺。",
        "History of allergic rhinitis; regular Cetirizine refill at ENT clinic.",
        "全身蕁麻疹發作搔癢難耐，急診注射抗組織胺後改開口服類固醇 Prednisolone 短期控制。",
        "Acute urticaria and itching; ER antihistamine followed by oral Prednisolone.",
        "皮膚搔癢起紅點，皮膚科開立 Hydroxyzine 睡前止癢。",
        "Pruritic rash on trunk post-dosing; prescribed Atarax 25mg HS.",
        "顯影劑檢查前預防性給予抗過敏用藥類固醇與抗組織胺。",
        "CT contrast allergy prophylaxis prior to scheduled tumor assessment scan.",
        "輕微皮膚過敏發紅，服用第二代抗組織胺三天後緩解。",
        "Drug-induced mild skin eruption; treated with oral antihistamine.",
        "既往過敏體質，換季打噴嚏流鼻水續領抗組織胺。",
        "Infusion reaction prophylaxis per clinical trial protocol.",
    ],
    "Hyperlipidemia": [
        "高血脂既往史，LDL 112 mg/dL，持續服用 Lipitor 20mg 睡前控制。",
        "History of hyperlipidemia; continue Atorvastatin 20mg QD.",
        "慢性高膽固醇血症，因下週出差提前 8 天回診續領冠脂妥慢箋。",
        "Dyslipidemia stable on Rosuvastatin 10mg QD; early refill due to work travel.",
        "抽血追蹤低密度膽固醇偏高，門診將降血脂藥劑量從 10mg 調升為 20mg。",
        "LDL-C remained elevated at 148 mg/dL; uptitrate Atorvastatin from 10mg to 20mg QD.",
        "既往高血脂病史多年，規律於心臟科領取史他汀類藥物。",
        "Routine lipid clinic follow-up; renew Crestor 10mg QD for 28 days.",
        "高三酸甘油脂與高膽固醇，持續服藥未有肌肉痠痛副作用。",
        "Baseline hypercholesterolemia; maintain Lipitor regimen without interruption.",
        "住院期間延續病人原本門診之降血脂處方。",
        "Hyperlipidemia controlled; patient returned 5 days early for chronic prescription refill.",
        "檢驗報告總膽固醇偏高，維持每日一顆立普妥。",
        "Known dyslipidemia prior to enrollment; continue statin therapy.",
        "門診續領降血脂慢箋，餘藥約 6 天。",
        "Cardiovascular risk management for chronic hyperlipidemia.",
    ],
    "Insomnia / Anxiety": [
        "慢性失眠既往史，長期睡前服用使蒂諾斯 Stilnox 10mg 助眠。",
        "History of chronic insomnia; continue Zolpidem 10mg HS, early refill 4 days prior.",
        "住院期間因環境陌生難以入睡，病房開立 Lorazepam 0.5mg 睡前必要時服用。",
        "Hospital-related insomnia and anxiety; Ativan 0.5mg HS PRN ordered.",
        "因擔心試驗檢驗結果出現焦慮緊張失眠，開立短期抗焦慮藥。",
        "Mild anxiety prior to MRI scan; single dose Alprazolam 0.5mg prescribed.",
        "長期焦慮症於身心科追蹤，規律領取贊安諾慢箋。",
        "Baseline generalized anxiety disorder; continue stable Lorazepam regimen.",
        "試驗期間主訴入睡困難與多夢，門診加開助眠藥 Zoldem。",
        "New onset sleep disturbance during steroid pulse; Zolpidem 5mg HS started.",
        "睡前焦慮心悸難入眠，給予安定文半顆緩解。",
        "Insomnia worsened post-enrollment; titrated sleep aid dose.",
        "既往失眠病史 3 年，續領慢箋 28 天。",
        "Pre-procedure claustrophobia/anxiety prophylaxis before imaging.",
        "夜間淺眠易醒，身心科門診續開助眠藥物。",
        "Chronic sleep disorder maintained on baseline hypnotic.",
    ],
}


# ---------------------------------------------------------------------------
# 2. AE / MH / PROPHYLAXIS Linkage Corpus (Text + Temporal Relation to Day 1)
# ---------------------------------------------------------------------------
# Tuple: (text, prior_to_trial_day1_int, label)
LINKAGE_SAMPLES: List[Tuple[str, int, str]] = [
    # --- MH (Medical History: chronic pre-existing conditions) ---
    ("既往高血壓病史多年，門診規律追蹤血壓，續開降壓藥控制。", 1, "MH"),
    ("History of essential hypertension (HTN) for 6 years; continue baseline Norvasc.", 1, "MH"),
    ("第二型糖尿病既往史，HbA1c 6.8%，續開 Glucophage 慢箋。", 1, "MH"),
    ("Known Type 2 diabetes mellitus prior to ICF; maintain chronic Metformin.", 1, "MH"),
    ("高血脂既往史，長期睡前服用 Lipitor 20mg 控制膽固醇。", 1, "MH"),
    ("Baseline hyperlipidemia well controlled on Rosuvastatin 10mg QD.", 1, "MH"),
    ("胃食道逆流既往史多年，長期服用耐適恩慢箋。", 1, "MH"),
    ("Chronic GERD history; early refill 7 days prior due to travel.", 1, "MH"),
    ("慢性失眠病史 5 年，長期於身心科領取使蒂諾斯。", 1, "MH"),
    ("Pre-existing allergic rhinitis; routine Cetirizine refill.", 1, "MH"),
    ("既往糖尿病與高血壓病史，因連假提早 6 天回診續領常規處方。", 1, "MH"),
    ("Long-standing osteoarthritis knee pain; baseline Celecoxib continued.", 1, "MH"),
    ("既往心律不整病史，持續服用康肯控制心跳。", 1, "MH"),
    ("Chronic coronary artery disease; ongoing Aspirin 100mg QD.", 1, "MH"),
    ("原慢性高血壓追蹤多年，門診常規續開降壓藥物控制。", 1, "MH"),
    ("Known baseline HTN; routine follow-up continuation of antihypertensive.", 1, "MH"),
    ("既往病史：第二型糖尿病，本次住院病房延續原門診降血糖藥。", 0, "MH"),
    ("Inpatient continuation of patient's chronic home antihypertensive medication.", 0, "MH"),
    ("病人原本就有高血壓慢箋，這次提早回診續開相同降壓藥。", 1, "MH"),
    ("Chronic baseline statin therapy started prior to study Day 1.", 1, "MH"),
    ("既往胃潰瘍病史，續領每日一顆質子幫浦抑制劑。", 1, "MH"),
    ("History of chronic insomnia prior to enrollment; continue Stilnox HS.", 1, "MH"),
    ("慢性高血脂追蹤穩定，提前 5 天領取慢箋。", 1, "MH"),
    ("Pre-enrollment diagnosis of T2DM; routine oral hypoglycemic refill.", 1, "MH"),

    # --- AE (Adverse Event: new-onset or worsened event after Trial Day 1) ---
    ("試驗藥物輸注後手臂出現紅疹搔癢，開立 Cetirizine 止癢。", 0, "AE"),
    ("New onset maculopapular skin rash on Day 5; started Zyrtec 10mg QD.", 0, "AE"),
    ("給藥後第 2 天出現發燒 38.4 度併畏寒，急診開立普拿疼後收入病房續開 Scanol。", 0, "AE"),
    ("Post-infusion pyrexia (BT 38.5 C) developed after Cycle 1 Day 1; treated with Acetaminophen.", 0, "AE"),
    ("試驗期間新發生噁心嘔吐，給予 Primperan 口服止吐藥。", 0, "AE"),
    ("New nausea and vomiting after study dosing; Metoclopramide PRN given.", 0, "AE"),
    ("試驗開始後於急診診斷急性泌尿道感染，給予 Augmentin 後轉病房續用 Curam。", 0, "AE"),
    ("Acute bacterial UTI developed on Study Day 18; oral antibiotic initiated.", 0, "AE"),
    ("試驗期間跌倒挫傷引起急性腰痛，急診施打 Keto 30mg IV STAT 止痛。", 0, "AE"),
    ("Acute lower back pain post-enrollment; ER Ketorolac STAT administered.", 0, "AE"),
    ("給藥週期中出現新發上腹悶痛與胃部不適，門診加開胃藥緩解。", 0, "AE"),
    ("New dyspepsia reported at Week 3 visit; started Famotidine.", 0, "AE"),
    ("試驗後出現周邊神經抽痛不適，加開 Pregabalin 緩解症狀。", 0, "AE"),
    ("Newly developed peripheral neuropathy pain during Cycle 3.", 0, "AE"),
    ("輸注後突發蕁麻疹與全身搔癢，給予抗組織胺與短期口服類固醇。", 0, "AE"),
    ("Acute urticaria following study treatment; Prednisolone short course.", 0, "AE"),
    ("試驗期間新診斷社區型肺炎，開立 Cravit 抗生素治療 7 天。", 0, "AE"),
    ("Hospitalization for acute pneumonia on Day 24; started Levofloxacin.", 0, "AE"),
    ("住院觀察期間因焦慮出現新發失眠，開立睡前助眠藥。", 0, "AE"),
    ("New-onset headache reported at Week 2 visit; Acetaminophen PRN.", 0, "AE"),
    ("試驗用藥後血壓飆升至 168/98 mmHg，門診調整並加開降壓藥。", 0, "AE"),
    ("Elevated BP 166/96 mmHg on Day 14; initiated Amlodipine.", 0, "AE"),
    ("給藥後腹瀉每日四次，給予 Loperamide 止瀉。", 0, "AE"),
    ("Acute watery diarrhea developed post-dosing; treated with Imodium.", 0, "AE"),

    # --- PROPHYLAXIS (Pre-medication / Procedure / GI / Surgical Prophylaxis) ---
    ("試驗藥物輸注前 30 分鐘預防性給予 Ondansetron 8mg IV 止吐。", 0, "PROPHYLAXIS"),
    ("Given 30 min prior to study drug infusion: Zofran 8mg IV to reduce emesis.", 0, "PROPHYLAXIS"),
    ("輸注前常規給予 Diphenhydramine 與 Dexamethasone 降低輸注過敏風險。", 0, "PROPHYLAXIS"),
    ("Routine Benadryl 25mg + Dexa 4mg administered prior to infusion per protocol.", 0, "PROPHYLAXIS"),
    ("因併用高劑量類固醇，預防性加開胃藥 Pantoprazole 保護胃黏膜。", 0, "PROPHYLAXIS"),
    ("GI stress ulcer prophylaxis initiated alongside corticosteroid therapy.", 0, "PROPHYLAXIS"),
    ("手術置放人工血管前預防性施打 Cefazolin 1g IV 單次。", 0, "PROPHYLAXIS"),
    ("Surgical antimicrobial prophylaxis prior to port-A placement; Cefazolin IV STAT.", 0, "PROPHYLAXIS"),
    ("電腦斷層顯影劑檢查前預防過敏，給予類固醇與抗組織胺預處理。", 0, "PROPHYLAXIS"),
    ("CT contrast allergy prophylaxis prior to scheduled tumor scan.", 0, "PROPHYLAXIS"),
    ("為預防 NSAID 引起之胃部潰瘍，預防性併用 Famotidine。", 0, "PROPHYLAXIS"),
    ("Prophylactic antiemetic protocol before Cycle 2 study infusion.", 0, "PROPHYLAXIS"),
    ("切片檢查前預防性給予口服鎮靜抗焦慮藥。", 0, "PROPHYLAXIS"),
    ("Pre-procedure anxiety prophylaxis prior to MRI imaging.", 0, "PROPHYLAXIS"),
    ("化療與標靶治療前例行預先給藥降低輸注反應。", 0, "PROPHYLAXIS"),
    ("Low-dose Aspirin taken daily for primary cardiovascular risk reduction.", 1, "PROPHYLAXIS"),
    ("輸注前投予止吐藥以減少試驗用藥噁心不適。", 0, "PROPHYLAXIS"),
    ("Routine antipyretic and antihistamine prior to Cycle 1 infusion.", 0, "PROPHYLAXIS"),
]


# Evidence retrieval clinical keywords (bilingual) for highlighting note sentences
EVIDENCE_CUE_KEYWORDS = {
    "ER_TO_WARD_DUPLICATE": [
        "急診", "病房", "收入", "住院", "轉入", "改開", "續開", "重開",
        "er", "emergency", "ward", "admit", "admission", "inpatient", "switched", "continued",
    ],
    "EARLY_REFILL_LEFTOVER": [
        "提早", "提前", "餘藥", "出國", "連假", "出差", "慢箋", "續領", "回診", "剩餘",
        "early", "refill", "travel", "holiday", "leftover", "remaining", "stockpile", "chronic",
    ],
    "DOSE_TITRATION": [
        "調升", "調降", "調整", "加量", "減量", "改為", "偏高", "控制不佳", "劑量", "頻次",
        "titrat", "uptitrat", "increase", "decrease", "adjust", "escalat", "dose", "mg",
    ],
    "PRN_STAT_CONTEXTUAL": [
        "必要時", "單次", "急用", "靜脈", "止痛針", "退燒", "突發", "緩解",
        "prn", "stat", "rescue", "single dose", "breakthrough", "acute", "iv",
    ],
    "DUPLICATE_ORDER": [
        "重複", "同日", "加開", "處方", "醫囑", "duplicate", "re-order", "same day",
    ],
}


def scrub_negated_clauses(text: str) -> str:
    """NegEx-style bilingual negation scrubber synchronized 1:1 with web/src/engine/localNlpModel.ts."""
    out = text or ""
    pseudo_pairs = [
        (r"無效", " __PSEUDO_INEFF__ "),
        (r"無明顯改善|無改善|無緩解|沒有改善", " __PSEUDO_NOIMP__ "),
        (r"無法控制", " __PSEUDO_UNCTRL__ "),
        (r"無法入睡", " __PSEUDO_NO_SLEEP__ "),
        (r"無法忍受", " __PSEUDO_UNBEAR__ "),
        (r"無力", " __PSEUDO_WEAK__ "),
        (r"\bno improvement\b", " __PSEUDO_EN_NOIMP__ "),
        (r"\bwithout relief\b", " __PSEUDO_EN_NOREL__ "),
        (r"\bnot controlled\b", " __PSEUDO_EN_UNCTRL__ "),
        (r"\bgram[- ]negative\b", " __PSEUDO_EN_GRAMNEG__ "),
    ]
    for pat, tok in pseudo_pairs:
        out = re.sub(pat, tok, out, flags=re.IGNORECASE)

    # Postfix/prefix short clinical negation cues: 'Fever (-)', 'HTN (-)', 'non-febrile', 'afebrile', 'X was ruled out'
    out = re.sub(r"\b[a-z][a-z0-9/\-]{1,20}\s*\(\s*-\s*\)", " ", out, flags=re.IGNORECASE)
    out = re.sub(r"\bnon-[a-z][a-z\-]{1,24}\b", " ", out, flags=re.IGNORECASE)
    out = re.sub(r"\bafebrile\b", " ", out, flags=re.IGNORECASE)
    out = re.sub(r"\b[a-z][a-z0-9\-]{2,24}\s+(?:was|is|were)\s+ruled\s+out\b", " ", out, flags=re.IGNORECASE)

    # English NegEx: allows comma-separated ROS lists ('Denies fever, nausea, or rash') while stopping at . ; contrastives or vitals
    out = re.sub(
        r"(?:\bw/o\b|\br/o\b|\b(?:no history of|denies|denied|negative for|without evidence of|without|ruled out|"
        r"no evidence of|no known|free of|no|not)\b)"
        r"(?:(?:\s+|,\s*)(?!but\b|however\b|although\b|except\b|yet\b|though\b|developed\b|started\b|"
        r"prescribed\b|requiring\b|confirmed\b|bt\s+\d|bp\s+\d)[^.;\n，。；、\s]+){1,10}",
        " ",
        out,
        flags=re.IGNORECASE,
    )

    # Chinese NegEx: stops strictly at half-width/full-width punctuation, vitals, '因', or contrastive terminators
    out = re.sub(
        r"(?:沒有|並無|未見|未有|不曾|否認|排除|無)(?:明顯)?"
        r"(?:(?!但|惟|唯|卻|而|仍|因|出現|伴隨|合併|開立|給予|，|。|；|、|,|\.|;|:|\n|\s+(?:bp|bt)\s+\d).){1,14}",
        " ",
        out,
        flags=re.IGNORECASE,
    )

    for tok, orig in [
        ("__PSEUDO_INEFF__", "無效"),
        ("__PSEUDO_NOIMP__", "無改善"),
        ("__PSEUDO_UNCTRL__", "無法控制"),
        ("__PSEUDO_NO_SLEEP__", "無法入睡"),
        ("__PSEUDO_UNBEAR__", "無法忍受"),
        ("__PSEUDO_WEAK__", "無力"),
        ("__PSEUDO_EN_NOIMP__", "no improvement"),
        ("__PSEUDO_EN_NOREL__", "without relief"),
        ("__PSEUDO_EN_UNCTRL__", "not controlled"),
        ("__PSEUDO_EN_GRAMNEG__", "gram negative"),
    ]:
        out = out.replace(tok, orig)

    return re.sub(r"\s+", " ", out).strip()


def _augment_train_only(
    texts: List[str],
    labels: np.ndarray,
    extra_col: np.ndarray = None,
    prefixes: List[str] = None,
    seed: int = RANDOM_SEED,
) -> Tuple[List[str], np.ndarray, np.ndarray]:
    """
    Train-fold-only preprocessing: scrubs negated clauses identically to inference (zero train/serve skew)
    and avoids injecting spurious random note-header prefixes (e.g. '[ER Note]') into feature weights.
    """
    scrubbed_texts = [scrub_negated_clauses(s) or s for s in texts]
    return (
        scrubbed_texts,
        np.array(labels),
        np.array(extra_col) if extra_col is not None else None,
    )


def _bootstrap_ci_macro_f1(y_true: np.ndarray, y_pred: np.ndarray, n_boot: int = 1000, seed: int = RANDOM_SEED) -> List[float]:
    rng = np.random.RandomState(seed)
    n = len(y_true)
    scores = []
    for _ in range(n_boot):
        idx = rng.randint(0, n, size=n)
        scores.append(float(f1_score(y_true[idx], y_pred[idx], average="macro", zero_division=0)))
    lo, hi = np.percentile(scores, [2.5, 97.5])
    return [round(float(lo), 4), round(float(hi), 4)]


def exact_mcnemar_test(y_true: np.ndarray, y_pred_a: np.ndarray, y_pred_b: np.ndarray) -> Dict:
    """
    Exact two-sided McNemar's paired test comparing Model A vs. Baseline B on identical items.
    Uses log-space binomial probability via math.lgamma (immune to float underflow for large m).
    """
    a_ok = (np.asarray(y_pred_a) == np.asarray(y_true))
    b_ok = (np.asarray(y_pred_b) == np.asarray(y_true))
    b = int(np.sum(a_ok & (~b_ok)))
    c = int(np.sum((~a_ok) & b_ok))
    m = b + c
    if m == 0:
        p_val = 1.0
    else:
        k = min(b, c)
        log_half_m = -m * math.log(2.0)
        log_m_fact = math.lgamma(m + 1)
        tail = 0.0
        for i in range(k + 1):
            log_pmf = log_m_fact - math.lgamma(i + 1) - math.lgamma(m - i + 1) + log_half_m
            tail += math.exp(log_pmf)
        p_val = min(1.0, 2.0 * tail)
    return {
        "n_paired": int(len(y_true)),
        "model_only_correct_b": b,
        "baseline_only_correct_c": c,
        "exact_two_sided_p": float(f"{p_val:.4e}") if 0.0 < p_val < 1e-4 else round(float(p_val), 6),
    }


TRIVIAL_PROPHYLAXIS_CUES = (
    "預防",
    "輸注前",
    "手術前",
    "檢查前",
    "預處理",
    "預先給藥",
    "prophylax",
    "pre-med",
    "premed",
    "pre-procedure",
    "prior to infusion",
    "prior to study",
    "before cycle",
)


def trivial_linkage_rule(text: str, prior_to_trial_day1: bool) -> str:
    """
    Transparent 2-line deterministic baseline:
      1. prior_to_trial_day1 -> MH
      2. explicit prophylaxis / pre-medication keyword -> PROPHYLAXIS
      3. else -> AE
    """
    if prior_to_trial_day1:
        return "MH"
    low = (text or "").lower()
    if any(cue in low for cue in TRIVIAL_PROPHYLAXIS_CUES):
        return "PROPHYLAXIS"
    return "AE"


def _export_linear_model(
    vectorizer: TfidfVectorizer,
    clf: LogisticRegression,
    extra_feature_names: List[str] = None,
) -> Dict:
    """Serialize TfidfVectorizer + LogisticRegression into compact JSON for browser inference."""
    vocab = vectorizer.vocabulary_
    inv_vocab = [""] * len(vocab)
    for token, idx in vocab.items():
        inv_vocab[idx] = token

    idf = [round(float(x), 5) for x in vectorizer.idf_]
    coef = [[round(float(w), 5) for w in row] for row in clf.coef_]
    intercept = [round(float(b), 5) for b in clf.intercept_]

    return {
        "analyzer": vectorizer.analyzer,
        "ngram_range": list(vectorizer.ngram_range),
        "sublinear_tf": bool(vectorizer.sublinear_tf),
        "classes": list(clf.classes_),
        "vocab": inv_vocab,
        "idf": idf,
        "extra_features": extra_feature_names or [],
        "coef": coef,
        "intercept": intercept,
    }


def _eval_leak_free_train_val_test(
    base_texts: List[str],
    base_labels: np.ndarray,
    extra_col: np.ndarray = None,
    max_features: int = 900,
) -> Dict:
    """
    Strictly leak-free 70% Train / 15% Validation / 15% Held-out Test protocol:
      1. Partition strictly on unique original template indices (0 template overlap across splits).
      2. Apply prefix augmentation ONLY to the training partition.
      3. Select regularization hyperparameter C strictly on Validation set.
      4. Lock best model and evaluate ONCE on untouched Held-out Test set with 95% Bootstrap CI.
    """
    indices = np.arange(len(base_texts))
    idx_train, idx_temp, y_train_raw, y_temp = train_test_split(
        indices, base_labels, test_size=0.30, stratify=base_labels, random_state=RANDOM_SEED
    )
    idx_val, idx_test, y_val, y_test = train_test_split(
        idx_temp, y_temp, test_size=0.50, stratify=y_temp, random_state=RANDOM_SEED
    )

    # Hard assertion: 0 unique template overlap across splits
    assert len(set(idx_train) & set(idx_val)) == 0
    assert len(set(idx_train) & set(idx_test)) == 0
    assert len(set(idx_val) & set(idx_test)) == 0

    tr_texts, y_train, tr_extra = _augment_train_only(
        [base_texts[i] for i in idx_train],
        y_train_raw,
        extra_col[idx_train] if extra_col is not None else None,
        seed=RANDOM_SEED,
    )

    vec = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=max_features, max_df=0.85, sublinear_tf=True)
    X_tr = vec.fit_transform(tr_texts)
    X_va = vec.transform([scrub_negated_clauses(base_texts[i]) or base_texts[i] for i in idx_val])
    X_te = vec.transform([scrub_negated_clauses(base_texts[i]) or base_texts[i] for i in idx_test])

    if extra_col is not None:
        X_tr = np.hstack([X_tr.toarray(), tr_extra])
        X_va = np.hstack([X_va.toarray(), extra_col[idx_val]])
        X_te = np.hstack([X_te.toarray(), extra_col[idx_test]])

    best_c, best_val_f1, best_clf = 1.0, -1.0, None
    for c_val in (0.5, 1.0, 2.5, 5.0):
        clf = LogisticRegression(C=c_val, max_iter=1000, random_state=RANDOM_SEED)
        clf.fit(X_tr, y_train)
        val_pred = clf.predict(X_va)
        val_f1 = float(f1_score(y_val, val_pred, average="macro", zero_division=0))
        if val_f1 > best_val_f1:
            best_val_f1 = val_f1
            best_c = c_val
            best_clf = clf

    val_pred = best_clf.predict(X_va)
    test_pred = best_clf.predict(X_te)

    return {
        "split_protocol": "Unique-Template Stratified Split (Train-Only Augmentation, 0 Template Overlap)",
        "template_overlap": 0,
        "split_sizes_unique": {"train": len(idx_train), "val": len(idx_val), "test": len(idx_test)},
        "selected_C_on_val": best_c,
        "val_accuracy": round(float(accuracy_score(y_val, val_pred)), 4),
        "val_macro_f1": round(float(f1_score(y_val, val_pred, average="macro", zero_division=0)), 4),
        "test_accuracy": round(float(accuracy_score(y_test, test_pred)), 4),
        "test_macro_f1": round(float(f1_score(y_test, test_pred, average="macro", zero_division=0)), 4),
        "test_macro_f1_95ci": _bootstrap_ci_macro_f1(y_test, test_pred),
    }


def _nested_cv_eval(
    base_texts: List[str],
    base_labels: np.ndarray,
    extra_col: np.ndarray = None,
    max_features: int = 900,
    n_splits: int = 5,
    analyzer: str = "char_wb",
    ngram_range: Tuple[int, int] = (2, 4),
    return_oof: bool = False,
):
    """
    Strictly leak-free Nested 5-Fold CV on unique original templates:
    Augmentation and hyperparameter C tuning occur strictly inside each training fold.
    """
    outer_skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=RANDOM_SEED)
    y_true_all, y_pred_all, maj_pred_all, oof_indices, fold_best_cs = [], [], [], [], []

    for fold_idx, (train_idx, val_idx) in enumerate(outer_skf.split(base_texts, base_labels)):
        assert len(set(train_idx) & set(val_idx)) == 0
        # Fold-level majority class baseline (strictly from outer train_idx)
        maj_cls = Counter(base_labels[train_idx]).most_common(1)[0][0]
        maj_pred_all.extend([maj_cls] * len(val_idx))

        # Inner split on train_idx to pick C without peeking at outer val_idx
        in_tr, in_va = train_test_split(
            train_idx, test_size=0.20, stratify=base_labels[train_idx], random_state=RANDOM_SEED + fold_idx
        )
        in_tr_texts, in_y_tr, in_tr_extra = _augment_train_only(
            [base_texts[i] for i in in_tr],
            base_labels[in_tr],
            extra_col[in_tr] if extra_col is not None else None,
            seed=RANDOM_SEED + fold_idx,
        )
        in_vec = TfidfVectorizer(analyzer=analyzer, ngram_range=ngram_range, max_features=max_features, max_df=0.85, sublinear_tf=True)
        X_in_tr = in_vec.fit_transform(in_tr_texts)
        X_in_va = in_vec.transform([scrub_negated_clauses(base_texts[i]) or base_texts[i] for i in in_va])
        if extra_col is not None:
            X_in_tr = np.hstack([X_in_tr.toarray(), in_tr_extra])
            X_in_va = np.hstack([X_in_va.toarray(), extra_col[in_va]])

        best_c, best_f1 = 1.0, -1.0
        for c_val in (0.5, 1.0, 2.5, 5.0):
            clf_in = LogisticRegression(C=c_val, max_iter=1000, random_state=RANDOM_SEED)
            clf_in.fit(X_in_tr, in_y_tr)
            f1_in = float(f1_score(base_labels[in_va], clf_in.predict(X_in_va), average="macro", zero_division=0))
            if f1_in > best_f1:
                best_f1 = f1_in
                best_c = c_val

        # Refit on full outer train_idx (with train-only augmentation) and evaluate on outer val_idx
        tr_texts, y_tr, tr_extra = _augment_train_only(
            [base_texts[i] for i in train_idx],
            base_labels[train_idx],
            extra_col[train_idx] if extra_col is not None else None,
            seed=RANDOM_SEED + fold_idx,
        )
        vec = TfidfVectorizer(analyzer=analyzer, ngram_range=ngram_range, max_features=max_features, max_df=0.85, sublinear_tf=True)
        X_tr = vec.fit_transform(tr_texts)
        X_va = vec.transform([scrub_negated_clauses(base_texts[i]) or base_texts[i] for i in val_idx])
        if extra_col is not None:
            X_tr = np.hstack([X_tr.toarray(), tr_extra])
            X_va = np.hstack([X_va.toarray(), extra_col[val_idx]])

        fold_best_cs.append(best_c)
        clf = LogisticRegression(C=best_c, max_iter=1000, random_state=RANDOM_SEED)
        clf.fit(X_tr, y_tr)
        oof_indices.extend(list(val_idx))
        y_true_all.extend(base_labels[val_idx])
        y_pred_all.extend(clf.predict(X_va))

    y_true_arr = np.array(y_true_all)
    y_pred_arr = np.array(y_pred_all)
    maj_pred_arr = np.array(maj_pred_all)
    metrics = {
        "samples_unique": len(base_texts),
        "cv_folds": n_splits,
        "leakage_free_nested_cv": True,
        "median_selected_C": float(np.median(fold_best_cs)),
        "accuracy": round(float(accuracy_score(y_true_arr, y_pred_arr)), 4),
        "macro_precision": round(float(precision_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)), 4),
        "macro_recall": round(float(recall_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true_arr, y_pred_arr, average="macro", zero_division=0)), 4),
        "macro_f1_95ci": _bootstrap_ci_macro_f1(y_true_arr, y_pred_arr),
    }
    if return_oof:
        return metrics, oof_indices, y_true_arr, y_pred_arr, maj_pred_arr
    return metrics


def train_and_export() -> Dict:
    # ------------------------------------------------------------------
    # Task 1: Indication (CMINDC) Classifier — Leak-Free Nested 5-Fold CV + 70/15/15
    # ------------------------------------------------------------------
    ind_base_texts: List[str] = []
    ind_base_labels: List[str] = []
    for label, sentences in INDICATION_TEMPLATES.items():
        for s in sentences:
            ind_base_texts.append(s)
            ind_base_labels.append(label)
    ind_labels_arr = np.array(ind_base_labels)

    ind_tvt_metrics = _eval_leak_free_train_val_test(ind_base_texts, ind_labels_arr, max_features=2200)
    ind_cv_metrics, _, ind_y_true_oof, ind_y_pred_oof, ind_maj_oof = _nested_cv_eval(
        ind_base_texts, ind_labels_arr, max_features=2200, n_splits=5, return_oof=True
    )
    ind_word_cv, _, _, ind_word_oof, _ = _nested_cv_eval(
        ind_base_texts, ind_labels_arr, max_features=2200, n_splits=5, analyzer="word", ngram_range=(1, 2), return_oof=True
    )
    ind_cv_metrics["num_classes"] = len(INDICATION_TEMPLATES)
    ind_cv_metrics["train_val_test"] = ind_tvt_metrics
    ind_cv_metrics["baselines_and_mcnemar"] = {
        "majority_class_baseline": {
            "accuracy": round(float(accuracy_score(ind_y_true_oof, ind_maj_oof)), 4),
            "macro_f1": round(float(f1_score(ind_y_true_oof, ind_maj_oof, average="macro", zero_division=0)), 4),
            "mcnemar_vs_proposed": exact_mcnemar_test(ind_y_true_oof, ind_y_pred_oof, ind_maj_oof),
        },
        "word_tfidf_baseline": {
            "accuracy": ind_word_cv["accuracy"],
            "macro_f1": ind_word_cv["macro_f1"],
            "macro_f1_95ci": ind_word_cv["macro_f1_95ci"],
            "mcnemar_vs_proposed": exact_mcnemar_test(ind_y_true_oof, ind_y_pred_oof, ind_word_oof),
        },
    }

    # Fit final Indication model on full corpus (zero train/serve NegEx skew, max_df=0.85 retains rare CJK clinical cues)
    full_ind_texts, full_ind_labels, _ = _augment_train_only(ind_base_texts, ind_labels_arr, seed=RANDOM_SEED)
    final_ind_vec = TfidfVectorizer(
        analyzer="char_wb",
        ngram_range=(2, 4),
        max_features=2200,
        max_df=0.85,
        sublinear_tf=True,
    )
    X_ind_full = final_ind_vec.fit_transform(full_ind_texts)
    final_ind_clf = LogisticRegression(C=ind_cv_metrics["median_selected_C"], max_iter=1000, random_state=RANDOM_SEED)
    final_ind_clf.fit(X_ind_full, full_ind_labels)

    # ------------------------------------------------------------------
    # Task 2: AE / MH / PROPHYLAXIS Linkage Classifier — Leak-Free Nested 5-Fold CV + 70/15/15
    # ------------------------------------------------------------------
    lnk_base_texts = [t for t, _, _ in LINKAGE_SAMPLES]
    lnk_priors_raw = [bool(p) for _, p, _ in LINKAGE_SAMPLES]
    lnk_priors_arr = np.array([p for _, p, _ in LINKAGE_SAMPLES], dtype=float).reshape(-1, 1) * 1.5
    lnk_labels_arr = np.array([lbl for _, _, lbl in LINKAGE_SAMPLES])

    lnk_tvt_metrics = _eval_leak_free_train_val_test(
        lnk_base_texts, lnk_labels_arr, extra_col=lnk_priors_arr, max_features=1200
    )
    lnk_cv_metrics, lnk_oof_idx, lnk_y_true_oof, lnk_y_pred_oof, lnk_maj_oof = _nested_cv_eval(
        lnk_base_texts, lnk_labels_arr, extra_col=lnk_priors_arr, max_features=1200, n_splits=5, return_oof=True
    )
    lnk_word_cv, _, _, lnk_word_oof, _ = _nested_cv_eval(
        lnk_base_texts, lnk_labels_arr, extra_col=lnk_priors_arr, max_features=1200, n_splits=5,
        analyzer="word", ngram_range=(1, 2), return_oof=True
    )
    lnk_trivial_oof = np.array([
        trivial_linkage_rule(lnk_base_texts[i], lnk_priors_raw[i]) for i in lnk_oof_idx
    ])
    lnk_cv_metrics["num_classes"] = 3
    lnk_cv_metrics["train_val_test"] = lnk_tvt_metrics
    lnk_cv_metrics["baselines_and_mcnemar"] = {
        "majority_class_baseline": {
            "accuracy": round(float(accuracy_score(lnk_y_true_oof, lnk_maj_oof)), 4),
            "macro_f1": round(float(f1_score(lnk_y_true_oof, lnk_maj_oof, average="macro", zero_division=0)), 4),
            "mcnemar_vs_proposed": exact_mcnemar_test(lnk_y_true_oof, lnk_y_pred_oof, lnk_maj_oof),
        },
        "trivial_rule_baseline": {
            "rule_definition": "prior_to_trial_day1 -> MH; premed/prophylaxis keywords -> PROPHYLAXIS; else -> AE",
            "accuracy": round(float(accuracy_score(lnk_y_true_oof, lnk_trivial_oof)), 4),
            "macro_f1": round(float(f1_score(lnk_y_true_oof, lnk_trivial_oof, average="macro", zero_division=0)), 4),
            "macro_f1_95ci": _bootstrap_ci_macro_f1(lnk_y_true_oof, lnk_trivial_oof),
            "mcnemar_vs_proposed": exact_mcnemar_test(lnk_y_true_oof, lnk_y_pred_oof, lnk_trivial_oof),
        },
        "word_tfidf_baseline": {
            "accuracy": lnk_word_cv["accuracy"],
            "macro_f1": lnk_word_cv["macro_f1"],
            "macro_f1_95ci": lnk_word_cv["macro_f1_95ci"],
            "mcnemar_vs_proposed": exact_mcnemar_test(lnk_y_true_oof, lnk_y_pred_oof, lnk_word_oof),
        },
    }

    # Fit final Linkage model on full corpus
    full_lnk_texts, full_lnk_labels, full_lnk_extra = _augment_train_only(
        lnk_base_texts, lnk_labels_arr, extra_col=lnk_priors_arr, seed=RANDOM_SEED + 1
    )
    final_lnk_vec = TfidfVectorizer(
        analyzer="char_wb",
        ngram_range=(2, 4),
        max_features=1200,
        max_df=0.85,
        sublinear_tf=True,
    )
    X_lnk_txt_full = final_lnk_vec.fit_transform(full_lnk_texts).toarray()
    X_lnk_full = np.hstack([X_lnk_txt_full, full_lnk_extra])
    final_lnk_clf = LogisticRegression(C=lnk_cv_metrics["median_selected_C"], max_iter=1000, random_state=RANDOM_SEED)
    final_lnk_clf.fit(X_lnk_full, full_lnk_labels)

    bundle = {
        "model_metadata": {
            "name": "ConMed-MiniNLP-v2 (Leak-Free Bilingual Char-Ngram Lower-Bound Baseline)",
            "training_framework": "scikit-learn LogisticRegression (L2) + char_wb TF-IDF (2-4 grams), Nested CV / Zero Template Overlap",
            "zero_api_key": True,
            "indication_cv": ind_cv_metrics,
            "linkage_cv": lnk_cv_metrics,
        },
        "indication_model": _export_linear_model(final_ind_vec, final_ind_clf),
        "linkage_model": _export_linear_model(
            final_lnk_vec,
            final_lnk_clf,
            extra_feature_names=["prior_to_trial_day1_x1.5"],
        ),
        "evidence_keywords": EVIDENCE_CUE_KEYWORDS,
    }

    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_path = os.path.join(root_dir, "web", "src", "data", "nlpModelWeights.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(bundle, f, ensure_ascii=False, separators=(",", ":"))

    size_kb = os.path.getsize(out_path) / 1024.0
    ind_bl = ind_cv_metrics["baselines_and_mcnemar"]
    lnk_bl = lnk_cv_metrics["baselines_and_mcnemar"]
    print(f"Exported leak-free NLP model to {out_path} ({size_kb:.1f} KB)")
    print(
        f"  Indication Leak-Free Nested 5-Fold CV -> Acc: {ind_cv_metrics['accuracy']:.4f}, "
        f"Macro-F1: {ind_cv_metrics['macro_f1']:.4f} (95% CI: {ind_cv_metrics['macro_f1_95ci']}) | "
        f"Word-TFIDF F1: {ind_bl['word_tfidf_baseline']['macro_f1']:.4f} "
        f"(McNemar p={ind_bl['word_tfidf_baseline']['mcnemar_vs_proposed']['exact_two_sided_p']:.4g}) | "
        f"Majority Acc: {ind_bl['majority_class_baseline']['accuracy']:.4f} "
        f"(McNemar p={ind_bl['majority_class_baseline']['mcnemar_vs_proposed']['exact_two_sided_p']:.4g})"
    )
    print(
        f"  AE/MH/Proph Leak-Free Nested 5-Fold CV -> Acc: {lnk_cv_metrics['accuracy']:.4f}, "
        f"Macro-F1: {lnk_cv_metrics['macro_f1']:.4f} (95% CI: {lnk_cv_metrics['macro_f1_95ci']}) | "
        f"Trivial Rule F1: {lnk_bl['trivial_rule_baseline']['macro_f1']:.4f} "
        f"(McNemar p={lnk_bl['trivial_rule_baseline']['mcnemar_vs_proposed']['exact_two_sided_p']:.4g}) | "
        f"Word-TFIDF F1: {lnk_bl['word_tfidf_baseline']['macro_f1']:.4f} "
        f"(McNemar p={lnk_bl['word_tfidf_baseline']['mcnemar_vs_proposed']['exact_two_sided_p']:.4g})"
    )
    return bundle


def predict_from_bundle(bundle: Dict, text: str, prior_to_trial_day1: bool = False) -> Dict:
    """Reference Python inference matching the exact TypeScript browser inference algorithm."""
    scrubbed = scrub_negated_clauses(text)
    if len(scrubbed) < 3:
        return {
            "indication": "Negated / Unspecified in Note (Verify Chart)",
            "indication_confidence": 0.0,
            "linkage": "MH" if prior_to_trial_day1 else "AE",
            "linkage_confidence": 0.0,
            "linkage_probs": {},
        }

    def _char_wb_ngrams(s: str, n_min: int, n_max: int) -> List[str]:
        tokens = []
        for word in s.lower().split():
            padded = f" {word} "
            L = len(padded)
            for n in range(n_min, n_max + 1):
                if L < n:
                    continue
                for i in range(L - n + 1):
                    tokens.append(padded[i : i + n])
        return tokens

    def _run_model(model: Dict, s: str, extra_vals: List[float]) -> Tuple[str, float, Dict[str, float]]:
        vocab_map = {tok: idx for idx, tok in enumerate(model["vocab"])}
        counts: Dict[int, int] = {}
        n_min, n_max = model["ngram_range"]
        for ng in _char_wb_ngrams(s, n_min, n_max):
            idx = vocab_map.get(ng)
            if idx is not None:
                counts[idx] = counts.get(idx, 0) + 1

        vec = np.zeros(len(model["vocab"]), dtype=float)
        idf = model["idf"]
        for idx, c in counts.items():
            tf = (1.0 + np.log(c)) if model["sublinear_tf"] else float(c)
            vec[idx] = tf * idf[idx]

        norm = np.linalg.norm(vec)
        if norm > 0:
            vec /= norm

        if extra_vals:
            vec = np.concatenate([vec, np.array(extra_vals, dtype=float)])

        logits = np.array(model["coef"], dtype=float) @ vec + np.array(model["intercept"], dtype=float)
        logits -= np.max(logits)
        probs = np.exp(logits)
        probs /= np.sum(probs)

        best_i = int(np.argmax(probs))
        prob_dict = {cls: round(float(p), 4) for cls, p in zip(model["classes"], probs)}
        return model["classes"][best_i], round(float(probs[best_i]), 4), prob_dict

    ind_label, ind_conf, ind_probs = _run_model(bundle["indication_model"], scrubbed, [])
    lnk_label, lnk_conf, lnk_probs = _run_model(
        bundle["linkage_model"], scrubbed, [1.5 if prior_to_trial_day1 else 0.0]
    )
    return {
        "indication": ind_label,
        "indication_confidence": ind_conf,
        "linkage": lnk_label,
        "linkage_confidence": lnk_conf,
        "linkage_probs": lnk_probs,
    }


if __name__ == "__main__":
    train_and_export()
