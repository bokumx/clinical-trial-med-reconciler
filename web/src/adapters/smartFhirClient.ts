/**
 * SMART on FHIR R4 Live Client with:
 * - `fhirGetAllPages()` following Bundle.link[relation="next"] + allowlist re-validation per page
 * - Full 11-resource fetch (+ MedicationStatement & DocumentReference)
 * - Live TW Core IG validation summary attached to fetched patient payload
 */

import {
  AdtTransfer,
  AllergyRecord,
  DiagnosisIcd10,
  DispenseRecord,
  EmarRecord,
  LabVitalRecord,
  ProcedureRecord,
  RawOrderInput,
  TwCoreBundleValidationReport,
  validateTwCoreBundle,
} from "../domain";
import {
  transformAllergies,
  transformConditions,
  transformDocumentReferences,
  transformEncountersToAdt,
  transformObservations,
  transformProcedures,
} from "./fhirClinicalTransformers";
import {
  transformAdministrations,
  transformDispenses,
  transformMedicationRequests,
  transformMedicationStatements,
} from "./fhirMedTransformers";
import {
  DEFAULT_SMART_SANDBOX_ISS,
  SmartUrlMode,
  buildSmartScopes,
  detectSmartUrlMode,
  exchangeSmartAuthCode,
  initiateSmartEhrLaunch,
  initiateSmartLaunch,
  initiateSmartStandaloneLaunch,
  validateTrustedSmartUrl,
} from "./smartAuth";

export {
  DEFAULT_SMART_SANDBOX_ISS,
  buildSmartScopes,
  detectSmartUrlMode,
  initiateSmartEhrLaunch,
  initiateSmartLaunch,
  initiateSmartStandaloneLaunch,
  validateTrustedSmartUrl,
};
export type { SmartUrlMode };

export interface SmartFhirLoadedPatient {
  iss: string;
  maskedSubjectCode: string;
  demographicsZh: string;
  demographicsEn: string;
  clinicalCourseZh: string;
  clinicalCourseEn: string;
  trialDay1: string;
  orders: RawOrderInput[];
  adtTransfers: AdtTransfer[];
  emarRecords: EmarRecord[];
  dispenseRecords: DispenseRecord[];
  diagnoses: DiagnosisIcd10[];
  labsVitals: LabVitalRecord[];
  procedures: ProcedureRecord[];
  allergies: AllergyRecord[];
  clinicalNote: string;
  twCoreValidation?: TwCoreBundleValidationReport;
  rawCounts: {
    medicationRequests: number;
    medicationStatements?: number;
    medicationAdministrations: number;
    encounters: number;
    conditions: number;
    observations: number;
    procedures: number;
    allergies: number;
    dispenses: number;
    documentReferences?: number;
  };
}

function maskSubjectId(rawId: string, prefix: string): string {
  let h = 2166136261;
  for (let i = 0; i < rawId.length; i++) {
    h ^= rawId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}-${(h >>> 0).toString(16).toUpperCase().padStart(6, "0").slice(0, 6)}`;
}

async function fhirGetResource(
  iss: string,
  path: string,
  token: string,
  fetchFn: typeof fetch = fetch
): Promise<any> {
  const url = `${iss.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
  validateTrustedSmartUrl(url, "FHIR resource request");
  const resp = await fetchFn(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/fhir+json, application/json" },
  });
  if (!resp.ok) return null;
  return resp.json();
}

/**
 * Fetch all pages of a FHIR R4 search Bundle via `Bundle.link[relation="next"]`.
 * Re-validates EVERY next-page URL against `validateTrustedSmartUrl()` before transmitting Bearer token.
 */
export async function fhirGetAllPages(
  iss: string,
  initialPath: string,
  token: string,
  options?: { maxPages?: number; maxEntries?: number; fetchFn?: typeof fetch }
): Promise<any[]> {
  const maxPages = options?.maxPages ?? 10;
  const maxEntries = options?.maxEntries ?? 400;
  const fetchFn = options?.fetchFn ?? fetch;

  const base = iss.replace(/\/+$/, "");
  let nextUrl: string | null = `${base}/${initialPath.replace(/^\/+/, "")}`;
  const visited = new Set<string>();
  const resources: any[] = [];

  for (let page = 0; page < maxPages && nextUrl && resources.length < maxEntries; page++) {
    const resolved: string = new URL(nextUrl, `${base}/`).toString();
    validateTrustedSmartUrl(resolved, "pagination next link");
    if (visited.has(resolved)) break;
    visited.add(resolved);

    const resp: Response = await fetchFn(resolved, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/fhir+json, application/json" },
    });
    if (!resp.ok) break;
    const bundle: any = await resp.json();
    const pageEntries = Array.isArray(bundle?.entry) ? bundle.entry : [];
    for (const item of pageEntries) {
      if (item?.resource) {
        resources.push(item.resource);
        if (resources.length >= maxEntries) break;
      }
    }

    const nextLink: any = Array.isArray(bundle?.link)
      ? bundle.link.find((lk: any) => String(lk?.relation || "").toLowerCase() === "next")
      : null;
    nextUrl = nextLink && typeof nextLink.url === "string" && nextLink.url.trim() ? nextLink.url.trim() : null;
  }

  return resources;
}

/** Step 2: Exchange OAuth 2.0 code for token and pull paginated FHIR R4 patient resources. */
export async function completeSmartOAuthAndFetch(): Promise<SmartFhirLoadedPatient> {
  const { pending, accessToken, patientId } = await exchangeSmartAuthCode();

  const [
    patientRes,
    medReqList,
    medStmtList,
    encList,
    condList,
    obsList,
    procList,
    allergyList,
    dispList,
    adminList,
    docList,
  ] = await Promise.all([
    fhirGetResource(pending.iss, `Patient/${patientId}`, accessToken),
    fhirGetAllPages(pending.iss, `MedicationRequest?patient=${patientId}&_count=50`, accessToken),
    fhirGetAllPages(pending.iss, `MedicationStatement?patient=${patientId}&_count=50`, accessToken).catch(() => []),
    fhirGetAllPages(pending.iss, `Encounter?patient=${patientId}&_count=50`, accessToken),
    fhirGetAllPages(pending.iss, `Condition?patient=${patientId}&_count=50`, accessToken),
    fhirGetAllPages(pending.iss, `Observation?patient=${patientId}&_count=50`, accessToken),
    fhirGetAllPages(pending.iss, `Procedure?patient=${patientId}&_count=30`, accessToken).catch(() => []),
    fhirGetAllPages(pending.iss, `AllergyIntolerance?patient=${patientId}&_count=30`, accessToken).catch(() => []),
    fhirGetAllPages(pending.iss, `MedicationDispense?patient=${patientId}&_count=50`, accessToken).catch(() => []),
    fhirGetAllPages(pending.iss, `MedicationAdministration?patient=${patientId}&_count=50`, accessToken).catch(() => []),
    fhirGetAllPages(pending.iss, `DocumentReference?patient=${patientId}&_count=20`, accessToken).catch(() => []),
  ]);

  const maskedSubjectCode = maskSubjectId(String(patientId), "STUDY-FHIR");
  const gender = patientRes?.gender || "unknown";
  const birthYear = patientRes?.birthDate && String(patientRes.birthDate).length >= 4 ? String(patientRes.birthDate).slice(0, 4) : "N/A";

  const orders = [...transformMedicationRequests(medReqList), ...transformMedicationStatements(medStmtList)]
    .slice(0, 120)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));

  const distinctDates = Array.from(new Set(orders.map((o) => o.start_date))).sort();
  let trialDay1 = new Date().toISOString().slice(0, 10);
  if (distinctDates.length >= 2) {
    const latest = distinctDates[distinctDates.length - 1];
    const latestYear = Number(latest.slice(0, 4));
    const earliestYear = Number(distinctDates[0].slice(0, 4));
    trialDay1 =
      latestYear - earliestYear >= 2
        ? Number(latest.slice(5, 7)) > 1
          ? `${latestYear}-01-01`
          : `${latestYear - 1}-12-01`
        : distinctDates[Math.floor(distinctDates.length * 0.5)];
  } else if (distinctDates.length === 1) {
    trialDay1 = distinctDates[0];
  }

  const adtTransfers = transformEncountersToAdt(encList);
  const diagnoses = transformConditions(condList, trialDay1);
  const labsVitals = transformObservations(obsList);
  const procedures = transformProcedures(procList);
  const allergies = transformAllergies(allergyList);
  const dispenseRecords = transformDispenses(dispList);
  const emarRecords = transformAdministrations(adminList);
  const docNotes = transformDocumentReferences(docList);

  const condLines = diagnoses.slice(0, 10).map((d) => `[${d.onset_date}] ${d.description} (${d.icd10})`).join("\n");
  const clinicalNote =
    `[Live SMART on FHIR R4 (${pending.launch_mode.toUpperCase()} Launch) — ${maskedSubjectCode} (Birth Year: ${birthYear}, Gender: ${gender})]\n` +
    `FHIR Server: ${pending.iss}\n` +
    `Fetched (paginated): ${medReqList.length} MedicationRequest, ${medStmtList.length} MedicationStatement, ${encList.length} Encounter, ${condList.length} Condition, ${obsList.length} Observation, ${docList.length} DocumentReference.\n\n` +
    `Problem List / Active Conditions:\n${condLines || "(No structured Condition resources returned)"}` +
    (docNotes.length > 0 ? `\n\nClinical Notes (DocumentReference):\n${docNotes.join("\n\n")}` : "");

  const pmhItems = Array.from(
    new Map(
      diagnoses
        .filter((d) => d.status === "CHRONIC_MH" || d.status === "INDEX_DISEASE")
        .map((d) => [d.description.toLowerCase(), `${d.description} (${d.onset_date.slice(0, 4)})`])
    ).values()
  ).slice(0, 5);

  const recentDx = [...diagnoses].filter((d) => d.status === "NEW_AE").pop() || diagnoses[diagnoses.length - 1];
  const recentOrder = orders[orders.length - 1];
  const pmhZh = pmhItems.length > 0 ? pmhItems.join("、") : "無紀錄慢性既往病史";
  const pmhEn = pmhItems.length > 0 ? pmhItems.join(", ") : "No chronic baseline conditions recorded";
  const recentZh = recentDx
    ? `${recentDx.onset_date} 就診，診斷「${recentDx.description}」。`
    : recentOrder
    ? `${recentOrder.start_date} 最近一次處方：${recentOrder.drug_name_raw}。`
    : "無近期急性就醫診斷紀錄。";
  const recentEn = recentDx
    ? `${recentDx.onset_date} visit for "${recentDx.description}".`
    : recentOrder
    ? `Latest prescription on ${recentOrder.start_date}: ${recentOrder.drug_name_raw}.`
    : "No recent acute encounter documented.";

  const sampleForValidation = [
    ...(patientRes ? [patientRes] : []),
    ...medReqList.slice(0, 5),
    ...medStmtList.slice(0, 3),
    ...encList.slice(0, 3),
    ...condList.slice(0, 3),
    ...obsList.slice(0, 3),
    ...docList.slice(0, 3),
  ];

  return {
    iss: pending.iss,
    maskedSubjectCode,
    demographicsZh: `SMART on FHIR 實機連線受試者（已去識別化：${gender} · 出生年 ${birthYear}）`,
    demographicsEn: `Live SMART on FHIR Subject (Masked: ${gender} · Birth Year ${birthYear})`,
    clinicalCourseZh: `【既往病史】${pmhZh}。\n【近期就醫原因】${recentZh}`,
    clinicalCourseEn: `Past Medical History: ${pmhEn}.\nRecent Visit: ${recentEn}`,
    trialDay1,
    orders,
    adtTransfers,
    emarRecords,
    dispenseRecords,
    diagnoses,
    labsVitals,
    procedures,
    allergies,
    clinicalNote,
    twCoreValidation: validateTwCoreBundle(sampleForValidation),
    rawCounts: {
      medicationRequests: medReqList.length,
      medicationStatements: medStmtList.length,
      medicationAdministrations: adminList.length,
      encounters: encList.length,
      conditions: condList.length,
      observations: obsList.length,
      procedures: procList.length,
      allergies: allergyList.length,
      dispenses: dispList.length,
      documentReferences: docList.length,
    },
  };
}
