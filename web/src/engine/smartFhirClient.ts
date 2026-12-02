/**
 * Real SMART on FHIR R4 Public Client (OAuth 2.0 + PKCE S256).
 *
 * Works with Harvard SMART App Launcher (https://launch.smarthealthit.org/) and any
 * standards-compliant FHIR R4 / TW Core FHIR server using EHR Launch flow:
 *   1. Detects ?iss=<fhir_base>&launch=<token> -> discovers .well-known/smart-configuration
 *   2. Performs OAuth 2.0 Authorization Code + PKCE (S256) redirect (zero client secret)
 *   3. Exchanges ?code=...&state=... for Bearer access_token + patient context
 *   4. Fetches live Patient, MedicationRequest, Encounter, Condition, Observation resources
 *   5. Transforms FHIR R4 bundles directly into ConMed-Reconciler Stage 1-4 data structures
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
} from "./reconciler";

const SMART_STORAGE_KEY = "conmed_smart_fhir_pending_v1";

/** Strict SMART FHIR issuer & OAuth endpoint allowlist (blocks untrusted OAuth phishing redirects). */
function validateTrustedSmartUrl(rawUrl: string, label: string): void {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid SMART FHIR ${label} URL format.`);
  }
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1";
  if (u.protocol !== "https:" && !isLocal) {
    throw new Error(`SMART FHIR ${label} must use HTTPS.`);
  }
  const allowedSuffixes = [
    "smarthealthit.org",
    "hapi.fhir.org",
    "fhir.epic.com",
    "cerner.com",
    "mohw.gov.tw",
    "ntuh.gov.tw",
    "vghtpe.gov.tw",
    "cgmh.org.tw",
  ];
  const allowed =
    isLocal || allowedSuffixes.some((sfx) => host === sfx || host.endsWith(`.${sfx}`));
  if (!allowed) {
    throw new Error(
      `Untrusted FHIR ${label} host (${host}). Configure ALLOWED_ISS_HOSTS before connecting custom EHR endpoints.`
    );
  }
}

/** Deterministic 6-char prototype pseudonym (for UI display only — production deployment must use server-side salted HMAC/UUID). */
function maskSubjectId(rawId: string, prefix: string): string {
  let h = 2166136261;
  for (let i = 0; i < rawId.length; i++) {
    h ^= rawId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}-${(h >>> 0).toString(16).toUpperCase().padStart(6, "0").slice(0, 6)}`;
}

interface PendingSmartSession {
  iss: string;
  token_endpoint: string;
  code_verifier: string;
  state: string;
  redirect_uri: string;
  client_id: string;
}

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
  rawCounts: {
    medicationRequests: number;
    medicationAdministrations: number;
    encounters: number;
    conditions: number;
    observations: number;
    procedures: number;
    allergies: number;
    dispenses: number;
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(byteLen = 32): string {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return base64UrlEncode(arr);
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(new Uint8Array(digest));
}

function getCleanRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function detectSmartUrlMode(): "launch" | "callback" | "none" {
  const params = new URLSearchParams(window.location.search);
  if (params.get("iss") && params.get("launch")) return "launch";
  if (params.get("code") && params.get("state")) return "callback";
  return "none";
}

/** Step 1: Discover SMART endpoints and redirect to EHR OAuth 2.0 Authorization Endpoint */
export async function initiateSmartEhrLaunch(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const iss = (params.get("iss") || "").replace(/\/+$/, "");
  const launch = params.get("launch") || "";
  if (!iss || !launch) throw new Error("Missing iss or launch query parameter.");
  validateTrustedSmartUrl(iss, "iss");

  // Discover .well-known/smart-configuration (fallback to CapabilityStatement /metadata)
  let authEndpoint = "";
  let tokenEndpoint = "";

  try {
    const wellKnownResp = await fetch(`${iss}/.well-known/smart-configuration`, {
      headers: { Accept: "application/json" },
    });
    if (wellKnownResp.ok) {
      const cfg = await wellKnownResp.json();
      authEndpoint = cfg.authorization_endpoint || "";
      tokenEndpoint = cfg.token_endpoint || "";
    }
  } catch {
    // Fallback below
  }

  if (!authEndpoint || !tokenEndpoint) {
    const metaResp = await fetch(`${iss}/metadata`, {
      headers: { Accept: "application/fhir+json, application/json" },
    });
    if (!metaResp.ok) throw new Error("Failed to discover SMART FHIR endpoints.");
    const meta = await metaResp.json();
    const secExts = meta?.rest?.[0]?.security?.extension || [];
    for (const ext of secExts) {
      if (String(ext.url || "").includes("oauth-uris")) {
        for (const sub of ext.extension || []) {
          if (sub.url === "authorize") authEndpoint = sub.valueUri;
          if (sub.url === "token") tokenEndpoint = sub.valueUri;
        }
      }
    }
  }

  if (!authEndpoint || !tokenEndpoint) {
    throw new Error("Could not locate authorization_endpoint / token_endpoint from FHIR server.");
  }
  // P1-5 FIX: Validate discovered OAuth authorization_endpoint & token_endpoint before redirect / token POST!
  validateTrustedSmartUrl(authEndpoint, "authorization_endpoint");
  validateTrustedSmartUrl(tokenEndpoint, "token_endpoint");

  const state = randomString(20);
  const codeVerifier = randomString(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const redirectUri = getCleanRedirectUri();
  const clientId = "conmed_reconciler_public_client";

  const pending: PendingSmartSession = {
    iss,
    token_endpoint: tokenEndpoint,
    code_verifier: codeVerifier,
    state,
    redirect_uri: redirectUri,
    client_id: clientId,
  };
  sessionStorage.setItem(SMART_STORAGE_KEY, JSON.stringify(pending));

  const scope = [
    "launch",
    "openid",
    "fhirUser",
    "patient/Patient.read",
    "patient/MedicationRequest.read",
    "patient/MedicationDispense.read",
    "patient/MedicationAdministration.read",
    "patient/Encounter.read",
    "patient/Condition.read",
    "patient/Observation.read",
    "patient/Procedure.read",
    "patient/AllergyIntolerance.read",
  ].join(" ");

  const authUrl = new URL(authEndpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("aud", iss);
  authUrl.searchParams.set("launch", launch);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  window.location.assign(authUrl.toString());
}

async function fhirGet(iss: string, path: string, token: string): Promise<any> {
  const resp = await fetch(`${iss}/${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/fhir+json, application/json",
    },
  });
  if (!resp.ok) return null;
  return resp.json();
}

function isoDateOnly(raw?: string): string | null {
  if (!raw || raw.length < 10) return null;
  const s = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function extractMedName(mr: any): string {
  const cc = mr?.medicationCodeableConcept;
  if (cc?.text) return String(cc.text);
  if (cc?.coding?.[0]?.display) return String(cc.coding[0].display);
  if (mr?.medicationReference?.display) return String(mr.medicationReference.display);
  return "Unknown Medication";
}

function extractDoseAndFreq(mr: any, medName: string): { dose: string; freq: string; route: string } {
  const di = mr?.dosageInstruction?.[0];
  let dose = "";
  const dq = di?.doseAndRate?.[0]?.doseQuantity;
  if (dq?.value !== undefined) {
    dose = `${dq.value} ${dq.unit || dq.code || ""}`.trim();
  } else {
    // Fallback: extract real dose from RxNorm display name (e.g. "Verapamil Hydrochloride 40 MG", "Digoxin 0.125 MG")
    const comboMatch = medName.match(/(\d+(?:\.\d+)?)\s*(MG|MCG|G)\s*\/[^0-9]*(\d+(?:\.\d+)?)\s*(MG|MCG|G)/i);
    const singleMatch = medName.match(/(\d+(?:\.\d+)?)\s*(MG\/ML|MG|MCG|UG|G|IU|ML)\b/i);
    if (comboMatch) {
      dose = `${comboMatch[1]}/${comboMatch[3]} ${comboMatch[2].toLowerCase()}`;
    } else if (singleMatch) {
      dose = `${singleMatch[1]} ${singleMatch[2].toLowerCase()}`;
    } else {
      dose = "1 dose";
    }
  }

  let freq = "QD";
  if (di?.asNeededBoolean) {
    freq = "PRN";
  } else if (di?.timing?.repeat?.frequency && di?.timing?.repeat?.period) {
    const f = Number(di.timing.repeat.frequency);
    const p = Number(di.timing.repeat.period);
    const unit = String(di.timing.repeat.periodUnit || "d").toLowerCase();
    if (unit === "d" && p === 1) {
      freq = f === 1 ? "QD" : f === 2 ? "BID" : f === 3 ? "TID" : f === 4 ? "QID" : `${f}x/d`;
    } else if (unit === "h") {
      freq = `Q${p}H`;
    }
  } else if (di?.text) {
    const txt = String(di.text).toUpperCase();
    if (txt.includes("PRN") || txt.includes("AS NEEDED")) freq = "PRN";
    else if (txt.includes("TWICE") || txt.includes("BID")) freq = "BID";
    else if (txt.includes("THREE") || txt.includes("TID")) freq = "TID";
    else if (txt.includes("FOUR") || txt.includes("QID")) freq = "QID";
  } else if (/\binjection\b/i.test(medName) && !/insulin/i.test(medName)) {
    freq = "STAT";
  }

  const nameLower = medName.toLowerCase();
  // Preserve blank route "" when unspecified rather than guessing "PO"
  const route =
    di?.route?.text ||
    di?.route?.coding?.[0]?.display ||
    (String(di?.text || "").toLowerCase().includes("intravenous") || nameLower.includes("injection")
      ? "IV"
      : nameLower.includes("inhaler")
      ? "INH"
      : "");

  return { dose, freq, route: String(route || "").trim() };
}

/** Step 2: Exchange OAuth 2.0 code for token and pull live FHIR R4 patient resources */
export async function completeSmartOAuthAndFetch(): Promise<SmartFhirLoadedPatient> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code") || "";
  const state = params.get("state") || "";

  const rawPending = sessionStorage.getItem(SMART_STORAGE_KEY);
  if (!rawPending) {
    throw new Error("SMART session expired or not found in sessionStorage. Please re-launch from SMART Launcher.");
  }
  const pending = JSON.parse(rawPending) as PendingSmartSession;
  if (pending.state !== state) {
    throw new Error("OAuth2 state mismatch. Please re-launch from SMART Launcher.");
  }

  // Exchange authorization code + PKCE code_verifier for access token
  const body = new URLSearchParams();
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", pending.redirect_uri);
  body.set("client_id", pending.client_id);
  body.set("code_verifier", pending.code_verifier);

  const tokenResp = await fetch(pending.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  if (!tokenResp.ok) {
    const errTxt = await tokenResp.text();
    throw new Error(`SMART token exchange failed (${tokenResp.status}): ${errTxt.slice(0, 180)}`);
  }

  const tokenData = await tokenResp.json();
  const accessToken = tokenData.access_token as string;
  const patientId = tokenData.patient as string;

  // Clean URL query params so reload won't replay consumed OAuth code
  window.history.replaceState({}, document.title, pending.redirect_uri);
  sessionStorage.removeItem(SMART_STORAGE_KEY);

  if (!accessToken || !patientId) {
    throw new Error("SMART token response did not include access_token and patient context.");
  }

  // Fetch core + supplementary FHIR R4 resources in parallel (including MedicationAdministration for eMAR)
  const [patientRes, medBundle, encBundle, condBundle, obsBundle, procBundle, allergyBundle, dispBundle, adminBundle] =
    await Promise.all([
      fhirGet(pending.iss, `Patient/${patientId}`, accessToken),
      fhirGet(pending.iss, `MedicationRequest?patient=${patientId}&_count=80`, accessToken),
      fhirGet(pending.iss, `Encounter?patient=${patientId}&_count=40`, accessToken),
      fhirGet(pending.iss, `Condition?patient=${patientId}&_count=40`, accessToken),
      fhirGet(pending.iss, `Observation?patient=${patientId}&_count=30`, accessToken),
      fhirGet(pending.iss, `Procedure?patient=${patientId}&_count=20`, accessToken).catch(() => null),
      fhirGet(pending.iss, `AllergyIntolerance?patient=${patientId}&_count=20`, accessToken).catch(() => null),
      fhirGet(pending.iss, `MedicationDispense?patient=${patientId}&_count=30`, accessToken).catch(() => null),
      fhirGet(pending.iss, `MedicationAdministration?patient=${patientId}&_count=40`, accessToken).catch(() => null),
    ]);

  // 1. Masked Patient Demographics (NEVER store or render raw patient name or full DOB in UI!)
  const maskedSubjectCode = maskSubjectId(String(patientId), "STUDY-FHIR");
  const gender = patientRes?.gender || "unknown";
  const birthDate = patientRes?.birthDate || "";
  const birthYear = birthDate && birthDate.length >= 4 ? birthDate.slice(0, 4) : "N/A";

  // 2. MedicationRequest -> RawOrderInput[] (exclude cancelled / entered-in-error / draft orders!)
  const medEntries = (medBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter(
      (r: any) =>
        r?.resourceType === "MedicationRequest" &&
        !["cancelled", "entered-in-error", "draft"].includes(String(r?.status || "").toLowerCase())
    );

  const orders: RawOrderInput[] = medEntries
    .map((mr: any, idx: number) => {
      const start =
        isoDateOnly(mr?.dispenseRequest?.validityPeriod?.start) ||
        isoDateOnly(mr?.authoredOn);
      if (!start) return null;

      const catCode = String(mr?.category?.[0]?.coding?.[0]?.code || "").toLowerCase();
      const setting = catCode.includes("inpatient")
        ? "WARD"
        : catCode.includes("emergency")
        ? "ER"
        : "OPD";

      // Default 1d for inpatient/ER orders lacking duration (never inflate acute hospital orders to 28d!)
      let daysSupply = setting === "OPD" ? 28 : 1;
      const expDur = mr?.dispenseRequest?.expectedSupplyDuration?.value;
      if (expDur && Number(expDur) > 0) {
        daysSupply = Math.min(Math.max(Math.round(Number(expDur)), 1), 180);
      } else {
        const end = isoDateOnly(mr?.dispenseRequest?.validityPeriod?.end);
        if (end && end >= start) {
          const diff = Math.round(
            (new Date(end).getTime() - new Date(start).getTime()) / 86400000
          ) + 1;
          daysSupply = Math.min(Math.max(diff, 1), 180);
        }
      }

      const medName = extractMedName(mr);
      const { dose, freq, route } = extractDoseAndFreq(mr, medName);

      return {
        // Use full mr.id (no inconsistent truncation!) so Dispense & eMAR references match 100%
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
    .filter((x: RawOrderInput | null): x is RawOrderInput => x !== null)
    .slice(0, 80)
    .sort((a: RawOrderInput, b: RawOrderInput) => a.start_date.localeCompare(b.start_date));

  // Pick a clinically realistic simulated Trial Day 1 near the recent clinical era
  const distinctOrderDates = Array.from(new Set(orders.map((o) => o.start_date))).sort();
  let trialDay1 = new Date().toISOString().slice(0, 10);
  if (distinctOrderDates.length >= 2) {
    const latest = distinctOrderDates[distinctOrderDates.length - 1];
    const latestYear = Number(latest.slice(0, 4));
    const earliestYear = Number(distinctOrderDates[0].slice(0, 4));
    if (latestYear - earliestYear >= 2) {
      const latestMonth = Number(latest.slice(5, 7));
      trialDay1 = latestMonth > 1 ? `${latestYear}-01-01` : `${latestYear - 1}-12-01`;
    } else {
      trialDay1 = distinctOrderDates[Math.floor(distinctOrderDates.length * 0.5)];
    }
  } else if (distinctOrderDates.length === 1) {
    trialDay1 = distinctOrderDates[0];
  }

  // 3. Encounter -> AdtTransfer[] (sorted chronologically oldest -> newest)
  const encEntries = (encBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "Encounter");

  const adtTransfers: AdtTransfer[] = encEntries
    .slice(0, 20)
    .map((enc: any, idx: number) => {
      const cls = String(enc?.class?.code || "AMB").toUpperCase();
      const unit =
        enc?.location?.[0]?.location?.display ||
        enc?.type?.[0]?.text ||
        enc?.type?.[0]?.coding?.[0]?.display ||
        cls;
      const isIcu = /icu|ccu|intensive/i.test(String(unit));
      const evType =
        cls === "EMER"
          ? "ER_ADMIT"
          : isIcu
          ? "ICU_ADMIT"
          : cls === "IMP"
          ? "INPATIENT_ADMIT"
          : "OPD_VISIT";
      return {
        event_id: `ENC-${String(idx + 1).padStart(2, "0")}`,
        event_type: evType,
        care_unit: String(unit),
        in_time: String(enc?.period?.start || "").replace("T", " ").slice(0, 16) || "N/A",
        out_time: String(enc?.period?.end || "").replace("T", " ").slice(0, 16) || "N/A",
      };
    })
    .sort((a: AdtTransfer, b: AdtTransfer) => a.in_time.localeCompare(b.in_time));

  // 4. Condition -> DiagnosisIcd10[] (NEVER default undated conditions to trialDay1 as fake NEW_AE!)
  const condEntries = (condBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "Condition");

  const diagnoses: DiagnosisIcd10[] = condEntries
    .slice(0, 20)
    .map((c: any) => {
      const code = c?.code?.coding?.[0]?.code || "SNOMED";
      const desc = String(c?.code?.text || c?.code?.coding?.[0]?.display || "Unspecified Condition")
        .replace(/\s*\((disorder|finding|situation)\)\s*$/i, "");
      const onsetRaw = isoDateOnly(c?.onsetDateTime) || isoDateOnly(c?.recordedDate);
      const onset = onsetRaw || "UNKNOWN";
      const isCancer = /(carcinoma|neoplasm|cancer|malignant|tumor)/i.test(desc);
      const status =
        !onsetRaw || onsetRaw < trialDay1
          ? isCancer
            ? "INDEX_DISEASE"
            : "CHRONIC_MH"
          : "NEW_AE";
      return {
        icd10: String(code),
        description: desc,
        description_zh: desc,
        onset_date: onset,
        status,
      };
    })
    .sort((a: DiagnosisIcd10, b: DiagnosisIcd10) => a.onset_date.localeCompare(b.onset_date));

  // 5. Observation -> LabVitalRecord[] (LOINC-aware SBP/DBP + Fahrenheit -> Celsius conversion!)
  const obsEntries = (obsBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "Observation");

  const labsVitals: LabVitalRecord[] = obsEntries
    .map((ob: any) => {
      const dt = isoDateOnly(ob?.effectiveDateTime) || isoDateOnly(ob?.issued);
      const item = ob?.code?.text || ob?.code?.coding?.[0]?.display || "";
      let val = "";
      let rawUnit = String(ob?.valueQuantity?.unit || ob?.valueQuantity?.code || "");
      let numericVal: number | null = null;
      if (ob?.valueQuantity?.value !== undefined) {
        numericVal = Number(ob.valueQuantity.value);
        val = `${numericVal.toFixed(1)} ${rawUnit}`.trim();
      } else if (Array.isArray(ob?.component) && ob.component.length >= 2) {
        // Extract SBP (LOINC 8480-6) and DBP (LOINC 8462-4) explicitly so reversed component arrays never swap SBP/DBP!
        const findComp = (loinc: string, kw: RegExp) =>
          ob.component.find((cp: any) =>
            (cp?.code?.coding || []).some((cd: any) => cd?.code === loinc) ||
            kw.test(String(cp?.code?.text || cp?.code?.coding?.[0]?.display || ""))
          )?.valueQuantity?.value;
        const sbp = findComp("8480-6", /systolic/i);
        const dbp = findComp("8462-4", /diastolic/i);
        if (sbp !== undefined && dbp !== undefined) {
          val = `${sbp}/${dbp} mmHg`;
        } else {
          const vals = ob.component
            .map((cp: any) => cp?.valueQuantity?.value)
            .filter((v: any) => v !== undefined);
          if (vals.length >= 2) val = `${vals[0]}/${vals[1]} mmHg`;
        }
      }
      if (!dt || !item || !val) return null;
      const interpCode = String(ob?.interpretation?.[0]?.coding?.[0]?.code || "").toUpperCase();
      let flag: "HIGH" | "LOW" | "NORMAL" = "NORMAL";
      if (interpCode === "H" || interpCode === "HH" || interpCode === "HU" || interpCode === "A") flag = "HIGH";
      else if (interpCode === "L" || interpCode === "LL" || interpCode === "LU") flag = "LOW";
      else if (/blood pressure/i.test(item)) {
        const bpm = val.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
        if (bpm && (parseFloat(bpm[1]) >= 140 || parseFloat(bpm[2]) >= 90)) flag = "HIGH";
      } else if (/potassium/i.test(item)) {
        const km = val.match(/(\d+(?:\.\d+)?)/);
        if (km && parseFloat(km[1]) < 3.5) flag = "LOW";
      } else if (/temperature/i.test(item) && numericVal !== null) {
        // Convert Fahrenheit to Celsius before checking >= 38.0 C (prevents 98.6 degF normal temp false fever!)
        const isFahrenheit = /degf|°f|\bf\b/i.test(rawUnit) || numericVal > 45;
        const tempC = isFahrenheit ? ((numericVal - 32) * 5) / 9 : numericVal;
        if (tempC >= 38.0) flag = "HIGH";
      }
      const linkedDrugs: string[] = [];
      if (/blood pressure/i.test(item)) linkedDrugs.push("AMLODIPINE", "LOSARTAN", "VALSARTAN", "LISINOPRIL", "BISOPROLOL", "METOPROLOL", "VERAPAMIL");
      else if (/potassium/i.test(item)) linkedDrugs.push("POTASSIUM CHLORIDE");
      else if (/temperature/i.test(item)) linkedDrugs.push("ACETAMINOPHEN", "AMOXICILLIN / CLAVULANIC ACID", "LEVOFLOXACIN");
      return {
        date: dt,
        item: String(item),
        value: val,
        flag,
        linked_drugs: linkedDrugs,
      };
    })
    .filter((x: LabVitalRecord | null): x is LabVitalRecord => x !== null)
    .slice(0, 30);

  // Mask PHI in summary note (never expose raw name, full DOB, or raw hospital identifier)
  const condLines = diagnoses
    .slice(0, 10)
    .map((d) => `[${d.onset_date}] ${d.description} (${d.icd10})`)
    .join("\n");
  const clinicalNote =
    `[Live SMART on FHIR R4 Sandbox Summary — ${maskedSubjectCode} (Birth Year: ${birthYear}, Gender: ${gender})]\n` +
    `FHIR Server: ${pending.iss}\n` +
    `Fetched: ${medEntries.length} MedicationRequest (active/completed), ${encEntries.length} Encounter, ${condEntries.length} Condition, ${obsEntries.length} Observation.\n` +
    `Note: Simulated Trial Day 1 (${trialDay1}) is for sandbox demonstration only; real trial workflows require Protocol ResearchSubject First-Dose Date.\n\n` +
    `Problem List / Active Conditions:\n${condLines || "(No structured Condition resources returned)"}`;

  // Concise 2-part clinician handoff: Past Medical History vs. Most Recent Visit / Chief Reason
  const pmhItems = Array.from(
    new Map(
      diagnoses
        .filter((d) => d.status === "CHRONIC_MH" || d.status === "INDEX_DISEASE")
        .map((d) => [d.description.toLowerCase(), `${d.description} (${d.onset_date.slice(0, 4)})`])
    ).values()
  ).slice(0, 5);

  const recentDx = [...diagnoses].filter((d) => d.status === "NEW_AE").pop() || diagnoses[diagnoses.length - 1];
  const recentOrder = orders[orders.length - 1];
  const recentEnc = adtTransfers[adtTransfers.length - 1];

  const pmhTextZh = pmhItems.length > 0 ? pmhItems.join("、") : "無紀錄慢性既往病史";
  const pmhTextEn = pmhItems.length > 0 ? pmhItems.join(", ") : "No chronic baseline conditions recorded";

  const visitDate = recentDx?.onset_date || recentOrder?.start_date || recentEnc?.in_time.slice(0, 10) || "N/A";
  const recentEventZh = recentDx
    ? `${visitDate} 就診，診斷「${recentDx.description}」${recentOrder && visitDate !== "UNKNOWN" && Math.abs(new Date(recentOrder.start_date).getTime() - new Date(visitDate).getTime()) <= 14 * 86400000 ? `，開立 ${recentOrder.drug_name_raw}` : ""}。`
    : recentOrder
    ? `${recentOrder.start_date} 最近一次開立處方：${recentOrder.drug_name_raw}。`
    : "無近期急性就醫診斷紀錄。";
  const recentEventEn = recentDx
    ? `${visitDate} visit for "${recentDx.description}"${recentOrder && visitDate !== "UNKNOWN" && Math.abs(new Date(recentOrder.start_date).getTime() - new Date(visitDate).getTime()) <= 14 * 86400000 ? `, prescribed ${recentOrder.drug_name_raw}` : ""}.`
    : recentOrder
    ? `Latest prescription on ${recentOrder.start_date}: ${recentOrder.drug_name_raw}.`
    : "No recent acute encounter documented.";

  // 6. Procedure -> ProcedureRecord[]
  const procEntries = (procBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "Procedure");
  const procedures: ProcedureRecord[] = procEntries
    .slice(0, 15)
    .map((pr: any, idx: number) => {
      const dt =
        isoDateOnly(pr?.performedDateTime) ||
        isoDateOnly(pr?.performedPeriod?.start) ||
        "UNKNOWN";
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
    .sort((a: ProcedureRecord, b: ProcedureRecord) => a.date.localeCompare(b.date));

  // 7. AllergyIntolerance -> AllergyRecord[]
  const allergyEntries = (allergyBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "AllergyIntolerance");
  const allergies: AllergyRecord[] = allergyEntries.slice(0, 15).map((al: any, idx: number) => {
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

  // 8. MedicationDispense -> DispenseRecord[] (full refId match with MedicationRequest!)
  const dispEntries = (dispBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "MedicationDispense");
  const dispenseRecords: DispenseRecord[] = dispEntries.slice(0, 30).map((dp: any, idx: number) => {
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
      note_zh: extractMedName(dp),
    };
  });

  // 9. MedicationAdministration -> EmarRecord[] (P1-3 FIX: mixed not-done + completed NEVER deletes given ConMeds!)
  const adminEntries = (adminBundle?.entry || [])
    .map((e: any) => e.resource)
    .filter((r: any) => r?.resourceType === "MedicationAdministration");
  const emarAgg = new Map<string, EmarRecord>();
  for (let i = 0; i < adminEntries.length; i++) {
    const adm = adminEntries[i];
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
        note_zh: extractMedName(adm),
      });
    } else if (!isNotGiven) {
      if (eff && (existing.first_admin === "N/A" || eff < existing.first_admin)) existing.first_admin = eff;
      if (eff && (existing.last_admin === "N/A" || eff > existing.last_admin)) existing.last_admin = eff;
      existing.doses_given += 1;
      existing.status = status; // Upgrade prior NOT_GIVEN once any actual dose was administered!
    }
  }
  const emarRecords = Array.from(emarAgg.values());

  const clinicalCourseZh = `【既往病史】${pmhTextZh}。\n【近期就醫原因】${recentEventZh}`;
  const clinicalCourseEn = `Past Medical History: ${pmhTextEn}.\nRecent Visit: ${recentEventEn}`;

  return {
    iss: pending.iss,
    maskedSubjectCode,
    // STRICT PHI MASKING: Never render raw patientName or full YYYY-MM-DD birthDate in UI header!
    demographicsZh: `SMART on FHIR 實機連線受試者（已去識別化：${gender} · 出生年 ${birthYear}）`,
    demographicsEn: `Live SMART on FHIR Subject (Masked: ${gender} · Birth Year ${birthYear})`,
    clinicalCourseZh,
    clinicalCourseEn,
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
    rawCounts: {
      medicationRequests: medEntries.length,
      medicationAdministrations: adminEntries.length,
      encounters: encEntries.length,
      conditions: condEntries.length,
      observations: obsEntries.length,
      procedures: procEntries.length,
      allergies: allergyEntries.length,
      dispenses: dispEntries.length,
    },
  };
}
