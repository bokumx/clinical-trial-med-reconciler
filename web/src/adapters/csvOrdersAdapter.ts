/**
 * CSV Medication Order Adapter (Standard Taiwan/English CSV + MIMIC-IV v3.1 CSV schema).
 * Isolated in adapters/ so web/src/domain/ remains 100% pure and I/O-free.
 */

import { RawOrderInput } from "../domain/types";
import { diffDays, parseIsoDate, parsePartialOrFullDate } from "../domain/parsers";

function dosesPer24hToFreq(val: string): string {
  const n = parseFloat(val);
  if (Number.isNaN(n)) return "UNKNOWN";
  if (n <= 0) return "PRN";
  if (Math.abs(n - 1) < 0.2) return "QD";
  if (Math.abs(n - 2) < 0.2) return "BID";
  if (Math.abs(n - 3) < 0.2) return "TID";
  if (Math.abs(n - 4) < 0.2) return "QID";
  return `Q${Math.max(Math.round(24 / n), 1)}H`;
}

/** RFC-4180 compliant single CSV line splitter (preserves commas inside quoted drug names/strengths). */
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function normalizeCsvSetting(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return "OPD";
  const u = s.toUpperCase();
  if (u === "ER" || u === "ED" || s.includes("急診")) return "ER";
  if (u === "ICU" || u === "CCU" || s.includes("加護")) return "ICU";
  if (u === "WARD" || u === "IPD" || u === "INPATIENT" || s.includes("住院") || s.includes("病房")) return "WARD";
  if (u === "OPD" || u === "OUTPATIENT" || s.includes("門診") || s.includes("出院")) return "OPD";
  return u;
}

export interface ParsedOrdersCsvResult {
  orders: RawOrderInput[];
  ordersBySubject: Record<string, RawOrderInput[]>;
  detectedFormat: "mimic-iv-3.1" | "standard";
  totalRows: number;
  skippedRows: number;
  subjectIds: string[];
}

export function parseOrdersCsv(csvText: string): ParsedOrdersCsvResult {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      orders: [],
      ordersBySubject: {},
      detectedFormat: "standard",
      totalRows: 0,
      skippedRows: 0,
      subjectIds: [],
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^"|"$/g, "").toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  if (headers.includes("starttime") && headers.includes("drug")) {
    const iSubj = idx(["subject_id"]);
    const iPharm = idx(["pharmacy_id", "poe_id"]);
    const iDrugType = idx(["drug_type"]);
    const iDrug = idx(["drug"]);
    const iDoseVal = idx(["dose_val_rx"]);
    const iDoseUnit = idx(["dose_unit_rx"]);
    const iProdStr = idx(["prod_strength"]);
    const iDoses24 = idx(["doses_per_24_hrs"]);
    const iRoute = idx(["route"]);
    const iStart = idx(["starttime"]);
    const iStop = idx(["stoptime"]);
    const iUnit = idx(["careunit", "care_setting"]);

    const ordersBySubject: Record<string, RawOrderInput[]> = {};
    let skippedRows = 0;
    const maxRows = Math.min(lines.length, 2001);

    for (let r = 1; r < maxRows; r++) {
      const cols = splitCsvLine(lines[r]);
      const dType = iDrugType >= 0 ? (cols[iDrugType] || "MAIN").trim().toUpperCase() : "MAIN";
      if (dType === "BASE") {
        skippedRows++;
        continue;
      }
      const drug = iDrug >= 0 ? cols[iDrug] || "" : "";
      const startRaw = iStart >= 0 ? cols[iStart] || "" : "";
      if (!drug || !startRaw || startRaw.length < 10) {
        skippedRows++;
        continue;
      }

      const startDate = startRaw.slice(0, 10);
      const startDt = parseIsoDate(startDate);
      if (Number.isNaN(startDt.getTime())) {
        skippedRows++;
        continue;
      }

      const stopRaw = iStop >= 0 ? cols[iStop] || "" : "";
      let daysSupply = 1;
      if (stopRaw && stopRaw.length >= 10) {
        const stopDt = parseIsoDate(stopRaw.slice(0, 10));
        if (!Number.isNaN(stopDt.getTime())) {
          const rawDiff = diffDays(stopDt, startDt);
          if (rawDiff < 0) {
            skippedRows++;
            continue;
          }
          daysSupply = rawDiff + 1;
        }
      }

      const subjKey = iSubj >= 0 && cols[iSubj] ? cols[iSubj] : "SINGLE_SUBJECT";
      const unitRaw = iUnit >= 0 && cols[iUnit] ? cols[iUnit] : "Inpatient Ward";
      const setting = /(?:^|[\s/(-])(emergency|ed)\b/i.test(unitRaw)
        ? "ER"
        : /icu|ccu|intensive/i.test(unitRaw)
        ? "ICU"
        : /clinic|outpatient|opd|discharge/i.test(unitRaw)
        ? "OPD"
        : "WARD";

      const dv = iDoseVal >= 0 ? cols[iDoseVal] || "" : "";
      const du = iDoseUnit >= 0 ? cols[iDoseUnit] || "" : "";
      const ps = iProdStr >= 0 ? cols[iProdStr] || "" : "";
      const doseStr = `${dv} ${du}`.trim() || ps || "1 unit";

      const item: RawOrderInput = {
        order_id: iPharm >= 0 && cols[iPharm] ? `MIMIC-${cols[iPharm]}-${r}` : `MIMIC-${String(r).padStart(4, "0")}`,
        drug_name_raw: drug,
        dose: doseStr,
        frequency: iDoses24 >= 0 ? dosesPer24hToFreq(cols[iDoses24]) : "UNKNOWN",
        route: iRoute >= 0 && cols[iRoute] ? cols[iRoute] : "",
        start_date: startDate,
        days_supply: daysSupply,
        care_setting: setting,
        prescriber_dept: unitRaw,
      };
      if (!ordersBySubject[subjKey]) ordersBySubject[subjKey] = [];
      ordersBySubject[subjKey].push(item);
    }

    const subjectIds = Object.keys(ordersBySubject);
    return {
      orders: subjectIds.length > 0 ? ordersBySubject[subjectIds[0]] : [],
      ordersBySubject,
      detectedFormat: "mimic-iv-3.1",
      totalRows: lines.length - 1,
      skippedRows,
      subjectIds: subjectIds.filter((s) => s !== "SINGLE_SUBJECT"),
    };
  }

  const iSubj = idx(["subject_id", "usubjid", "patient_id", "病歷號"]);
  const iId = idx(["order_id", "id"]);
  const iDrug = idx(["drug_name_raw", "drug_name", "cmtrt", "drug", "medication", "藥名"]);
  const iDose = idx(["dose", "cmdose", "劑量"]);
  const iFreq = idx(["frequency", "freq", "cmdosfrq", "頻次"]);
  const iRoute = idx(["route", "cmroute", "途徑"]);
  const iStart = idx(["start_date", "cmstdtc", "起始日"]);
  const iDays = idx(["days_supply", "days", "天數"]);
  const iSetting = idx(["care_setting", "setting", "來源", "科別"]);
  const iDept = idx(["prescriber_dept", "dept", "department", "單位"]);

  const ordersBySubject: Record<string, RawOrderInput[]> = {};
  let skippedRows = 0;
  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r]);
    const drug = iDrug >= 0 ? cols[iDrug] : cols[1] || "";
    const startRaw = iStart >= 0 ? cols[iStart] : cols[5] || "";
    if (!drug || !startRaw) {
      skippedRows++;
      continue;
    }
    const parsedStart = parsePartialOrFullDate(startRaw);
    if (Number.isNaN(parsedStart.anchorDt.getTime())) {
      skippedRows++;
      continue;
    }
    const subjKey = iSubj >= 0 && cols[iSubj] ? cols[iSubj] : "SINGLE_SUBJECT";
    const item: RawOrderInput = {
      order_id: iId >= 0 && cols[iId] ? cols[iId] : `CSV-${String(r).padStart(3, "0")}`,
      drug_name_raw: drug,
      dose: iDose >= 0 ? cols[iDose] || "" : "",
      frequency: iFreq >= 0 ? cols[iFreq] || "UNKNOWN" : "UNKNOWN",
      route: iRoute >= 0 ? cols[iRoute] || "" : "",
      start_date: parsedStart.isoDisplay,
      days_supply: iDays >= 0 ? Number(cols[iDays]) || 1 : 1,
      care_setting: iSetting >= 0 && cols[iSetting] ? normalizeCsvSetting(cols[iSetting]) : "OPD",
      prescriber_dept: iDept >= 0 ? cols[iDept] || "" : "",
    };
    if (!ordersBySubject[subjKey]) ordersBySubject[subjKey] = [];
    ordersBySubject[subjKey].push(item);
  }
  const subjectIds = Object.keys(ordersBySubject);
  return {
    orders: subjectIds.length > 0 ? ordersBySubject[subjectIds[0]] : [],
    ordersBySubject,
    detectedFormat: "standard",
    totalRows: lines.length - 1,
    skippedRows,
    subjectIds: subjectIds.filter((s) => s !== "SINGLE_SUBJECT"),
  };
}

export const SAMPLE_UPLOAD_CSV = `order_id,drug_name_raw,dose,frequency,route,start_date,days_supply,care_setting,prescriber_dept
ORD-001,0.9% Normal Saline Flush,10 mL,Q8H,IV,2026-03-18,5,WARD,Oncology Ward 8B
ORD-002,Norvasc 5mg Tab,5 mg,QD,PO,2026-03-01,28,OPD,Cardiology OPD
ORD-003,Norvasc 5mg Tab,5 mg,QD,PO,2026-03-22,28,OPD,Cardiology OPD
ORD-004,Panadol 500mg Tab,500 mg,QID,PO,2026-03-18,3,WARD,General Med Ward 5A
ORD-005,Panadol 500mg Tab,500 mg,QID,PO,2026-03-19,5,WARD,Oncology Ward 8B
`;

export const SAMPLE_MIMIC_IV_CSV = `subject_id,hadm_id,pharmacy_id,starttime,stoptime,drug,dose_val_rx,dose_unit_rx,doses_per_24_hrs,route,careunit
99000001,29000001,500101,2026-02-05 09:00:00,2026-03-04 09:00:00,Amlodipine,5,mg,1,PO,Outpatient Clinic
99000001,29000001,500102,2026-02-05 09:00:00,2026-03-04 09:00:00,Metformin,500,mg,2,PO,Outpatient Clinic
99000001,29000001,500103,2026-02-26 10:00:00,2026-03-25 10:00:00,Amlodipine,5,mg,1,PO,Outpatient Clinic
99000001,29000001,500104,2026-02-26 10:00:00,2026-03-25 10:00:00,Metformin,500,mg,2,PO,Outpatient Clinic
99000001,29000001,500105,2026-03-10 14:00:00,2026-04-06 14:00:00,Amlodipine,10,mg,1,PO,Outpatient Clinic
99000001,29000001,500106,2026-03-14 21:30:00,2026-03-16 21:30:00,Acetaminophen,500,mg,4,PO,Emergency Department
99000001,29000001,500107,2026-03-14 21:30:00,2026-03-14 22:00:00,Ketorolac,30,mg,1,IV,Emergency Department
99000001,29000001,500108,2026-03-15 03:00:00,2026-03-19 03:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Medicine Ward 5A
99000001,29000001,500109,2026-03-15 11:00:00,2026-03-19 11:00:00,Acetaminophen,500,mg,4,PO,Oncology Ward 8B
99000001,29000001,500110,2026-03-15 11:00:00,2026-03-21 11:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Oncology Ward 8B
99000001,29000001,500111,2026-03-15 11:00:00,2026-03-21 11:00:00,"0.9% Sodium Chloride, Flush",10,mL,3,IV,Oncology Ward 8B
99000001,29000001,500112,2026-03-16 17:00:00,2026-03-19 17:00:00,Potassium Chloride,600,mg,3,PO,Oncology Ward 8B
99000001,29000001,500113,2026-03-17 14:00:00,2026-03-21 14:00:00,Cetirizine,10,mg,1,PO,Oncology Ward 8B
99000001,29000001,500114,2026-03-21 14:00:00,2026-03-23 14:00:00,"Amoxicillin / Clavulanic Acid",1000,mg,2,PO,Discharge Rx
`;
