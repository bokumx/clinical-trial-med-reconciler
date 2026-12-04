/**
 * Pure HL7 FHIR R4 Clinical Context Transformers:
 * - Encounter.location[] full bed-transfer chain + DISCHARGE expansion
 * - Condition with ICD-10-CM coding[] priority
 * - Observation with LOINC coding[] priority & °F -> °C conversion
 * - DocumentReference safe base64 UTF-8 SOAP text extraction
 * - Procedure & AllergyIntolerance
 */

import { AdtTransfer, AllergyRecord, DiagnosisIcd10, LabVitalRecord, ProcedureRecord } from "../domain";
import { isoDateOnly } from "./fhirMedTransformers";

function fmtDateTime(raw?: string): string {
  return String(raw || "").replace("T", " ").slice(0, 16) || "N/A";
}

/** Expand Encounter.location[] transfer chains into granular ADT rows (ER_ADMIT -> BED_TRANSFER -> DISCHARGE). */
export function transformEncountersToAdt(entries: any[]): AdtTransfer[] {
  const encs = entries.filter((r) => r?.resourceType === "Encounter");
  const adt: AdtTransfer[] = [];
  let seq = 0;

  for (const enc of encs.slice(0, 30)) {
    const cls = String(enc?.class?.code || "AMB").toUpperCase();
    const locs: any[] = Array.isArray(enc?.location) ? enc.location : [];

    if (locs.length > 0) {
      let lastUnit = "";
      let lastEnd = "";
      locs.forEach((loc, idx) => {
        const unit = String(loc?.location?.display || loc?.location?.reference || cls);
        const inTime = fmtDateTime(loc?.period?.start || enc?.period?.start);
        const outTime = fmtDateTime(loc?.period?.end || enc?.period?.end);
        const isIcu = /icu|ccu|intensive/i.test(unit);
        const isEr = /emerg|\ber\b|ed\b/i.test(unit) || (idx === 0 && cls === "EMER");
        const evType =
          idx === 0
            ? isEr
              ? "ER_ADMIT"
              : isIcu
              ? "ICU_ADMIT"
              : cls === "IMP"
              ? "INPATIENT_ADMIT"
              : "OPD_VISIT"
            : isIcu
            ? "ICU_ADMIT"
            : "BED_TRANSFER";
        adt.push({
          event_id: `ADT-${String(++seq).padStart(2, "0")}`,
          event_type: evType,
          care_unit: unit,
          in_time: inTime,
          out_time: outTime,
        });
        lastUnit = unit;
        if (outTime !== "N/A") lastEnd = outTime;
      });

      const encEnd = fmtDateTime(enc?.period?.end);
      const dischargeTime = encEnd !== "N/A" ? encEnd : lastEnd;
      if (enc?.status === "finished" && (cls === "IMP" || locs.length > 1) && dischargeTime && dischargeTime !== "N/A") {
        adt.push({
          event_id: `ADT-${String(++seq).padStart(2, "0")}`,
          event_type: "DISCHARGE",
          care_unit: lastUnit || "Inpatient Ward",
          in_time: dischargeTime,
          out_time: dischargeTime,
        });
      }
    } else {
      const unit = String(enc?.type?.[0]?.text || enc?.type?.[0]?.coding?.[0]?.display || cls);
      const isIcu = /icu|ccu|intensive/i.test(unit);
      const evType =
        cls === "EMER" ? "ER_ADMIT" : isIcu ? "ICU_ADMIT" : cls === "IMP" ? "INPATIENT_ADMIT" : "OPD_VISIT";
      adt.push({
        event_id: `ADT-${String(++seq).padStart(2, "0")}`,
        event_type: evType,
        care_unit: unit,
        in_time: fmtDateTime(enc?.period?.start),
        out_time: fmtDateTime(enc?.period?.end),
      });
    }
  }
  return adt.sort((a, b) => a.in_time.localeCompare(b.in_time));
}

/** Read ICD-10-CM coding[] first before SNOMED or text fallback. */
export function transformConditions(entries: any[], trialDay1: string): DiagnosisIcd10[] {
  return entries
    .filter((r) => r?.resourceType === "Condition")
    .slice(0, 30)
    .map((c) => {
      const codings: any[] = Array.isArray(c?.code?.coding) ? c.code.coding : [];
      const icd = codings.find((cd) => /icd-10/i.test(String(cd?.system || "")));
      const best = icd || codings[0];
      const code = String(best?.code || "SNOMED");
      const desc = String(c?.code?.text || best?.display || "Unspecified Condition").replace(
        /\s*\((disorder|finding|situation)\)\s*$/i,
        ""
      );
      const onsetRaw = isoDateOnly(c?.onsetDateTime) || isoDateOnly(c?.recordedDate);
      const onset = onsetRaw || "UNKNOWN";
      const isCancer = /(carcinoma|neoplasm|cancer|malignant|tumor)/i.test(desc) || /^C\d{2}/i.test(code);
      const status: DiagnosisIcd10["status"] =
        !onsetRaw || onsetRaw < trialDay1 ? (isCancer ? "INDEX_DISEASE" : "CHRONIC_MH") : "NEW_AE";
      return { icd10: code, description: desc, description_zh: desc, onset_date: onset, status };
    })
    .sort((a, b) => a.onset_date.localeCompare(b.onset_date));
}

/** Read LOINC coding[] directly before text heuristics, with explicit SBP/DBP and °F->°C handling. */
export function transformObservations(entries: any[]): LabVitalRecord[] {
  return entries
    .filter((r) => r?.resourceType === "Observation")
    .map((ob): LabVitalRecord | null => {
      const dt = isoDateOnly(ob?.effectiveDateTime) || isoDateOnly(ob?.issued);
      const codings: any[] = Array.isArray(ob?.code?.coding) ? ob.code.coding : [];
      const loinc = codings.find((cd) => /loinc/i.test(String(cd?.system || "")));
      const loincCode = String(loinc?.code || "");
      const item = String(ob?.code?.text || loinc?.display || codings[0]?.display || "");

      let val = "";
      const rawUnit = String(ob?.valueQuantity?.unit || ob?.valueQuantity?.code || "");
      let numericVal: number | null = null;
      if (ob?.valueQuantity?.value !== undefined) {
        numericVal = Number(ob.valueQuantity.value);
        val = `${numericVal.toFixed(1)} ${rawUnit}`.trim();
      } else if (typeof ob?.valueString === "string" && ob.valueString.trim()) {
        val = ob.valueString.trim();
      } else if (Array.isArray(ob?.component) && ob.component.length >= 2) {
        const findComp = (code: string, kw: RegExp) =>
          ob.component.find(
            (cp: any) =>
              (cp?.code?.coding || []).some((cd: any) => cd?.code === code) ||
              kw.test(String(cp?.code?.text || cp?.code?.coding?.[0]?.display || ""))
          )?.valueQuantity?.value;
        const sbp = findComp("8480-6", /systolic/i);
        const dbp = findComp("8462-4", /diastolic/i);
        if (sbp !== undefined && dbp !== undefined) val = `${sbp}/${dbp} mmHg`;
      }
      if (!dt || !item || !val) return null;

      const isBp = loincCode === "85354-9" || loincCode === "55284-4" || /blood pressure/i.test(item);
      const isK = loincCode === "2823-3" || loincCode === "6298-4" || /potassium/i.test(item);
      const isTemp = loincCode === "8310-5" || /temperature/i.test(item);
      const isWbc = loincCode === "6690-2" || /\bwbc\b|leukocyte/i.test(item);

      const interpCode = String(ob?.interpretation?.[0]?.coding?.[0]?.code || "").toUpperCase();
      let flag: "HIGH" | "LOW" | "NORMAL" = "NORMAL";
      if (["H", "HH", "HU", "A"].includes(interpCode)) flag = "HIGH";
      else if (["L", "LL", "LU"].includes(interpCode)) flag = "LOW";
      else if (isBp) {
        const bpm = val.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
        if (bpm && (parseFloat(bpm[1]) >= 140 || parseFloat(bpm[2]) >= 90)) flag = "HIGH";
      } else if (isK) {
        const km = val.match(/(\d+(?:\.\d+)?)/);
        if (km && parseFloat(km[1]) < 3.5) flag = "LOW";
      } else if (isTemp && numericVal !== null) {
        const isF = /degf|°f|\bf\b/i.test(rawUnit) || numericVal > 45;
        const tempC = isF ? ((numericVal - 32) * 5) / 9 : numericVal;
        if (tempC >= 38.0) flag = "HIGH";
      }

      const linkedDrugs: string[] = [];
      if (isBp) linkedDrugs.push("AMLODIPINE", "LOSARTAN", "VALSARTAN", "LISINOPRIL", "BISOPROLOL", "METOPROLOL", "VERAPAMIL");
      else if (isK) linkedDrugs.push("POTASSIUM CHLORIDE");
      else if (isTemp || isWbc) linkedDrugs.push("ACETAMINOPHEN", "AMOXICILLIN / CLAVULANIC ACID", "LEVOFLOXACIN");
      return { date: dt, item, value: val, flag, linked_drugs: linkedDrugs };
    })
    .filter((x): x is LabVitalRecord => x !== null)
    .slice(0, 40);
}

/** Decode base64 UTF-8 plain-text DocumentReference attachment safely (ignores binary PDFs/images). */
export function decodeDocumentReferenceText(doc: any): string {
  const att = doc?.content?.[0]?.attachment;
  const contentType = String(att?.contentType || "").toLowerCase();
  const isTextLike = !contentType || contentType.startsWith("text/") || contentType.includes("json");
  if (isTextLike && typeof att?.data === "string" && att.data.trim()) {
    try {
      const cleaned = att.data.replace(/\s+/g, "");
      const binary = atob(cleaned);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim();
      const nonPrintable = (decoded.match(/[\x00-\x08\x0E-\x1F]/g) || []).length;
      if (decoded && nonPrintable / Math.max(decoded.length, 1) < 0.05) {
        return decoded.slice(0, 1200);
      }
    } catch {
      // Fallback to description below
    }
  }
  return typeof doc?.description === "string" ? doc.description.trim().slice(0, 1200) : "";
}

export function transformDocumentReferences(entries: any[]): string[] {
  return entries
    .filter((r) => r?.resourceType === "DocumentReference" && r?.status !== "entered-in-error")
    .slice(0, 10)
    .map((doc) => {
      const text = decodeDocumentReferenceText(doc);
      if (!text) return "";
      const dt = isoDateOnly(doc?.date) || isoDateOnly(doc?.context?.period?.start) || "UNKNOWN";
      const title = String(doc?.type?.text || doc?.type?.coding?.[0]?.display || "Clinical Note");
      return `[${dt}] ${title}:\n${text}`;
    })
    .filter(Boolean);
}

export function transformProcedures(entries: any[]): ProcedureRecord[] {
  return entries
    .filter((r) => r?.resourceType === "Procedure")
    .slice(0, 20)
    .map((pr, idx) => {
      const dt = isoDateOnly(pr?.performedDateTime) || isoDateOnly(pr?.performedPeriod?.start) || "UNKNOWN";
      const desc = String(pr?.code?.text || pr?.code?.coding?.[0]?.display || "Clinical Procedure");
      const code = String(pr?.code?.coding?.[0]?.code || "PROC");
      return {
        procedure_id: `PRC-${String(idx + 1).padStart(2, "0")}`,
        date: dt,
        code,
        description: desc,
        description_zh: desc,
        unit: pr?.location?.display || "FHIR Clinical Unit",
        note_zh: pr?.status ? `FHIR Status: ${pr.status}` : "",
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function transformAllergies(entries: any[]): AllergyRecord[] {
  return entries
    .filter((r) => r?.resourceType === "AllergyIntolerance")
    .slice(0, 20)
    .map((al, idx) => {
      const dt = isoDateOnly(al?.recordedDate) || isoDateOnly(al?.onsetDateTime) || "UNKNOWN";
      const sub = String(al?.code?.text || al?.code?.coding?.[0]?.display || "Unspecified Allergen");
      const react = String(
        al?.reaction?.[0]?.manifestation?.[0]?.text ||
          al?.reaction?.[0]?.manifestation?.[0]?.coding?.[0]?.display ||
          "Allergic reaction"
      );
      const sev = String(al?.reaction?.[0]?.severity || al?.criticality || "MODERATE").toUpperCase();
      return {
        allergy_id: `ALG-${String(idx + 1).padStart(2, "0")}`,
        recorded_date: dt,
        substance: sub,
        reaction: react,
        reaction_zh: react,
        severity: sev,
        status: String(al?.clinicalStatus?.coding?.[0]?.code || "active").toUpperCase(),
      };
    });
}
