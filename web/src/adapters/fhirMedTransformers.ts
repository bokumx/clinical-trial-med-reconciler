/**
 * Pure HL7 FHIR R4 Medication Transformers (MedicationRequest, MedicationStatement,
 * MedicationDispense, MedicationAdministration).
 *
 * Improvements over legacy inline parser:
 * - Reads structured coding[] (RxNorm, WHO ATC, TW Core NHI 10-digit) before text fallback
 * - Removes erroneous `injection -> STAT` frequency guess (preserves honest blank when unspecified)
 * - Ingests outpatient/patient-reported MedicationStatement alongside MedicationRequest
 */

import { DispenseRecord, EmarRecord, RawOrderInput, DRUG_CATALOG } from "../domain";

const RXCUI_TO_CMDECOD = new Map<string, string>();
const ATC_TO_CMDECOD = new Map<string, string>();
for (const entry of DRUG_CATALOG) {
  if (entry.rxcui && !RXCUI_TO_CMDECOD.has(entry.rxcui)) RXCUI_TO_CMDECOD.set(entry.rxcui, entry.cmdecod);
  if (entry.atc_code && entry.atc_code !== "UNMAPPED" && !ATC_TO_CMDECOD.has(entry.atc_code)) {
    ATC_TO_CMDECOD.set(entry.atc_code, entry.cmdecod);
  }
}

export function isoDateOnly(raw?: string): string | null {
  if (!raw || raw.length < 10) return null;
  const s = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** Prefer structured coding[] (RxNorm / WHO ATC / TW Core NHI) display/lookup before plain text fallback. */
export function extractStructuredMedName(resource: any): string {
  const cc = resource?.medicationCodeableConcept;
  const codings: any[] = Array.isArray(cc?.coding) ? cc.coding : [];

  const rxCoding = codings.find((c) => /rxnorm/i.test(String(c?.system || "")));
  const atcCoding = codings.find((c) => /whocc\.no\/atc|atc/i.test(String(c?.system || "")));
  const nhiCoding = codings.find((c) => /medication-nhi-tw|nhi/i.test(String(c?.system || "")));

  const codedMatch =
    (rxCoding?.code && RXCUI_TO_CMDECOD.get(String(rxCoding.code))) ||
    (atcCoding?.code && ATC_TO_CMDECOD.get(String(atcCoding.code).toUpperCase())) ||
    "";

  const humanText =
    (nhiCoding?.display && String(nhiCoding.display)) ||
    (cc?.text && String(cc.text)) ||
    (rxCoding?.display && String(rxCoding.display)) ||
    (atcCoding?.display && String(atcCoding.display)) ||
    (codings[0]?.display && String(codings[0].display)) ||
    (resource?.medicationReference?.display && String(resource.medicationReference.display)) ||
    "";

  if (humanText && codedMatch && !humanText.toUpperCase().includes(codedMatch)) {
    return `${humanText} [${codedMatch}]`;
  }
  return humanText || codedMatch || "Unknown Medication";
}

function mapRouteFromCoding(di: any, medName: string): string {
  const routeCodings: any[] = Array.isArray(di?.route?.coding) ? di.route.coding : [];
  for (const c of routeCodings) {
    const code = String(c?.code || "").trim();
    const disp = String(c?.display || "").trim();
    const hay = `${code} ${disp}`.toLowerCase();
    if (/26643006|oral|\bpo\b/.test(hay)) return "PO";
    if (/127492001|nasogastric|\bng\b/.test(hay)) return "NG";
    if (/47625008|intravenous|\biv\b/.test(hay)) return "IV";
    if (/78421000|intramuscular|\bim\b/.test(hay)) return "IM";
    if (/34206005|subcutaneous|\bsc\b|\bsq\b/.test(hay)) return "SC";
    if (/18679011000001101|inhalation|respiratory/.test(hay)) return "INH";
    if (/6064005|topical/.test(hay)) return "TOP";
    if (/54485002|ophthalmic/.test(hay)) return "OPHTH";
    if (disp) return disp;
  }
  if (di?.route?.text) return String(di.route.text).trim();
  const diText = String(di?.text || "").toLowerCase();
  const nameLower = medName.toLowerCase();
  if (diText.includes("intravenous") || nameLower.includes("injection")) return "IV";
  if (nameLower.includes("inhaler")) return "INH";
  return "";
}

/** Extract dose, frequency, and route cleanly — strictly NO `injection -> STAT` guessing! */
export function extractDoseAndFreq(dosageInstruction: any, medName: string): { dose: string; freq: string; route: string } {
  const di = Array.isArray(dosageInstruction) ? dosageInstruction[0] : dosageInstruction;
  let dose = "";
  const dq = di?.doseAndRate?.[0]?.doseQuantity;
  if (dq?.value !== undefined) {
    dose = `${dq.value} ${dq.unit || dq.code || ""}`.trim();
  } else {
    const comboMatch = medName.match(/(\d+(?:\.\d+)?)\s*(MG|MCG|G)\s*\/[^0-9]*(\d+(?:\.\d+)?)\s*(MG|MCG|G)/i);
    const singleMatch = medName.match(/(\d+(?:\.\d+)?)\s*(MG\/ML|MG|MCG|UG|G|IU|ML)\b/i);
    if (comboMatch) dose = `${comboMatch[1]}/${comboMatch[3]} ${comboMatch[2].toLowerCase()}`;
    else if (singleMatch) dose = `${singleMatch[1]} ${singleMatch[2].toLowerCase()}`;
    else dose = "1 dose";
  }

  let freq = "";
  const timingCode = String(di?.timing?.code?.coding?.[0]?.code || di?.timing?.code?.text || "")
    .trim()
    .toUpperCase();
  if (di?.asNeededBoolean) {
    freq = timingCode ? `${timingCode} PRN` : "PRN";
  } else if (timingCode) {
    freq = timingCode;
  } else if (di?.timing?.repeat?.count === 1 && !di?.timing?.repeat?.period) {
    freq = "ONCE";
  } else if (di?.timing?.repeat?.frequency && di?.timing?.repeat?.period) {
    const f = Number(di.timing.repeat.frequency);
    const p = Number(di.timing.repeat.period);
    const unit = String(di.timing.repeat.periodUnit || "d").toLowerCase();
    if (unit === "d" && p === 1) {
      freq = f === 1 ? "QD" : f === 2 ? "BID" : f === 3 ? "TID" : f === 4 ? "QID" : `${f}x/d`;
    } else if (unit === "h") {
      freq = `Q${p}H`;
    } else if (unit === "wk" && f === 1) {
      freq = p === 1 ? "QW" : `Q${p}W`;
    }
  } else if (di?.text) {
    const txt = String(di.text).toUpperCase();
    if (txt.includes("PRN") || txt.includes("AS NEEDED")) freq = "PRN";
    else if (txt.includes("ONCE DAILY") || txt.includes("EVERY DAY") || /\bQD\b/.test(txt)) freq = "QD";
    else if (txt.includes("TWICE") || /\bBID\b/.test(txt)) freq = "BID";
    else if (txt.includes("THREE") || /\bTID\b/.test(txt)) freq = "TID";
    else if (txt.includes("FOUR") || /\bQID\b/.test(txt)) freq = "QID";
    else if (/\bSTAT\b|\bONCE\b/.test(txt)) freq = "ONCE";
  }

  return { dose, freq, route: mapRouteFromCoding(di, medName) };
}

export function transformMedicationRequests(entries: any[]): RawOrderInput[] {
  const valid = entries.filter(
    (r) =>
      r?.resourceType === "MedicationRequest" &&
      !["cancelled", "entered-in-error", "draft"].includes(String(r?.status || "").toLowerCase())
  );

  return valid
    .map((mr, idx): RawOrderInput | null => {
      const start = isoDateOnly(mr?.dispenseRequest?.validityPeriod?.start) || isoDateOnly(mr?.authoredOn);
      if (!start) return null;

      const catCode = String(mr?.category?.[0]?.coding?.[0]?.code || "").toLowerCase();
      const setting = catCode.includes("inpatient") ? "WARD" : catCode.includes("emergency") ? "ER" : "OPD";

      let daysSupply = setting === "OPD" ? 28 : 1;
      const expDur = mr?.dispenseRequest?.expectedSupplyDuration?.value;
      if (expDur && Number(expDur) > 0) {
        daysSupply = Math.min(Math.max(Math.round(Number(expDur)), 1), 180);
      } else {
        const end = isoDateOnly(mr?.dispenseRequest?.validityPeriod?.end);
        if (end && end >= start) {
          const diff = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1;
          daysSupply = Math.min(Math.max(diff, 1), 180);
        }
      }

      const medName = extractStructuredMedName(mr);
      const { dose, freq, route } = extractDoseAndFreq(mr?.dosageInstruction, medName);
      return {
        order_id: `FHIR-${mr.id ? String(mr.id) : String(idx + 1).padStart(3, "0")}`,
        drug_name_raw: medName,
        dose,
        frequency: freq,
        route,
        start_date: start,
        days_supply: daysSupply,
        care_setting: setting,
        prescriber_dept: mr?.requester?.display || (setting === "WARD" ? "Inpatient Ward" : "Outpatient Clinic"),
      };
    })
    .filter((x): x is RawOrderInput => x !== null);
}

export function transformMedicationStatements(entries: any[]): RawOrderInput[] {
  const valid = entries.filter(
    (r) =>
      r?.resourceType === "MedicationStatement" &&
      !["entered-in-error", "not-taken"].includes(String(r?.status || "").toLowerCase())
  );

  return valid
    .map((ms, idx): RawOrderInput | null => {
      const start =
        isoDateOnly(ms?.effectivePeriod?.start) ||
        isoDateOnly(ms?.effectiveDateTime) ||
        isoDateOnly(ms?.dateAsserted);
      if (!start) return null;

      let daysSupply = 28;
      const end = isoDateOnly(ms?.effectivePeriod?.end);
      if (end && end >= start) {
        const diff = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1;
        daysSupply = Math.min(Math.max(diff, 1), 180);
      }

      const medName = extractStructuredMedName(ms);
      const { dose, freq, route } = extractDoseAndFreq(ms?.dosage, medName);
      return {
        order_id: `FHIR-STMT-${ms.id ? String(ms.id) : String(idx + 1).padStart(3, "0")}`,
        drug_name_raw: medName,
        dose,
        frequency: freq,
        route,
        start_date: start,
        days_supply: daysSupply,
        care_setting: "OPD",
        prescriber_dept: ms?.informationSource?.display || "MedicationStatement (External/Home)",
      };
    })
    .filter((x): x is RawOrderInput => x !== null);
}

export function transformDispenses(entries: any[]): DispenseRecord[] {
  return entries
    .filter((r) => r?.resourceType === "MedicationDispense")
    .slice(0, 60)
    .map((dp, idx) => {
      const dt = isoDateOnly(dp?.whenHandedOver) || isoDateOnly(dp?.whenPrepared) || "UNKNOWN";
      const refId = String(dp?.authorizingPrescription?.[0]?.reference || "").split("/").pop() || "";
      const qtyDays = Number(dp?.daysSupply?.value || dp?.quantity?.value || 28);
      return {
        dispense_id: `DSP-${String(idx + 1).padStart(2, "0")}`,
        order_id: refId ? `FHIR-${refId}` : `DSP-${idx + 1}`,
        dispense_date: dt,
        quantity_days: Number.isFinite(qtyDays) ? Math.round(qtyDays) : 28,
        status: String(dp?.status || "completed").toUpperCase(),
        pharmacy_unit: dp?.performer?.[0]?.actor?.display || "FHIR Pharmacy",
        note_zh: extractStructuredMedName(dp),
      };
    });
}

export function transformAdministrations(entries: any[]): EmarRecord[] {
  const admins = entries.filter((r) => r?.resourceType === "MedicationAdministration");
  const emarAgg = new Map<string, EmarRecord>();
  for (let i = 0; i < admins.length; i++) {
    const adm = admins[i];
    const reqRef = String(adm?.request?.reference || "").split("/").pop() || "";
    const oid = reqRef ? `FHIR-${reqRef}` : `MAR-${i + 1}`;
    const eff = String(adm?.effectiveDateTime || adm?.effectivePeriod?.start || "").replace("T", " ").slice(0, 16);
    const status = String(adm?.status || "completed").toUpperCase();
    const isNotGiven = /NOT-DONE|ENTERED-IN-ERROR|STOPPED/i.test(status);
    const existing = emarAgg.get(oid);
    if (!existing) {
      emarAgg.set(oid, {
        order_id: oid,
        first_admin: !isNotGiven && eff ? eff : "N/A",
        last_admin: !isNotGiven && eff ? eff : "N/A",
        doses_given: isNotGiven ? 0 : 1,
        status: isNotGiven ? "NOT_GIVEN" : status,
        note_zh: extractStructuredMedName(adm),
      });
    } else if (!isNotGiven) {
      if (eff && (existing.first_admin === "N/A" || eff < existing.first_admin)) existing.first_admin = eff;
      if (eff && (existing.last_admin === "N/A" || eff > existing.last_admin)) existing.last_admin = eff;
      existing.doses_given += 1;
      existing.status = status;
    }
  }
  return Array.from(emarAgg.values());
}
