/**
 * Zero-Dependency HL7 FHIR R4 × Taiwan MOHW TW Core IG Live Validator.
 * Validates both R4 Required elements (ERROR) and TW Core Must-Support elements (MUST_SUPPORT).
 * Pure domain module (zero I/O, < 300 lines).
 */

export type TwCoreCheckLevel = "R4_REQUIRED" | "TW_CORE_MUST_SUPPORT";

export interface TwCoreCheckItem {
  path: string;
  level: TwCoreCheckLevel;
  passed: boolean;
  messageZh: string;
  messageEn: string;
}

export interface TwCoreValidationResult {
  resourceType: string;
  resourceId: string;
  r4Valid: boolean;
  twCoreMustSupportScore: number;
  twCoreMustSupportTotal: number;
  r4ErrorCount: number;
  mustSupportMissingCount: number;
  checks: TwCoreCheckItem[];
}

export interface TwCoreBundleValidationReport {
  totalResources: number;
  r4ValidResources: number;
  totalR4Errors: number;
  totalMustSupportMissing: number;
  results: TwCoreValidationResult[];
}

type Rec = Record<string, unknown>;

const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const hasStr = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;
const hasArr = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

function hasProfile(r: Rec, fragment: string): boolean {
  const meta = isObj(r.meta) ? r.meta : null;
  const profiles = meta && Array.isArray(meta.profile) ? meta.profile : [];
  return profiles.some((p) => typeof p === "string" && p.includes("twcore.mohw.gov.tw") && p.includes(fragment));
}

function hasCoding(cc: unknown): boolean {
  if (!isObj(cc) || !Array.isArray(cc.coding)) return false;
  return cc.coding.some((c) => isObj(c) && (hasStr(c.code) || hasStr(c.display)));
}

function hasMedication(r: Rec): boolean {
  return isObj(r.medicationCodeableConcept) || isObj(r.medicationReference);
}

function check(
  checks: TwCoreCheckItem[],
  path: string,
  level: TwCoreCheckLevel,
  passed: boolean,
  messageZh: string,
  messageEn: string
): void {
  checks.push({ path, level, passed, messageZh, messageEn });
}

export function validateTwCoreResource(resource: unknown): TwCoreValidationResult {
  if (!isObj(resource) || !hasStr(resource.resourceType)) {
    return {
      resourceType: "Unknown",
      resourceId: "",
      r4Valid: false,
      twCoreMustSupportScore: 0,
      twCoreMustSupportTotal: 0,
      r4ErrorCount: 1,
      mustSupportMissingCount: 0,
      checks: [
        {
          path: "resourceType",
          level: "R4_REQUIRED",
          passed: false,
          messageZh: "缺少合法的 FHIR R4 resourceType 欄位",
          messageEn: "Missing valid FHIR R4 resourceType field",
        },
      ],
    };
  }

  const rt = String(resource.resourceType);
  const resourceId = hasStr(resource.id) ? String(resource.id) : "(unassigned)";
  const checks: TwCoreCheckItem[] = [];

  if (rt === "Patient") {
    check(checks, "identifier", "TW_CORE_MUST_SUPPORT", hasArr(resource.identifier), "TW Core 識別碼 identifier[]", "TW Core identifier[]");
    check(checks, "gender", "TW_CORE_MUST_SUPPORT", hasStr(resource.gender), "性別 gender", "Patient gender");
    check(checks, "birthDate", "TW_CORE_MUST_SUPPORT", hasStr(resource.birthDate), "出生日期 birthDate", "Patient birthDate");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "Patient-twcore"), "TW Core Patient Profile 宣告", "TW Core Patient profile URL");
  } else if (rt === "MedicationRequest") {
    const validStatus = ["active", "on-hold", "cancelled", "completed", "entered-in-error", "stopped", "draft", "unknown"];
    const validIntent = ["proposal", "plan", "order", "original-order", "reflex-order", "filler-order", "instance-order", "option"];
    check(checks, "status", "R4_REQUIRED", validStatus.includes(String(resource.status || "")), "R4 必填 status", "R4 required status");
    check(checks, "intent", "R4_REQUIRED", validIntent.includes(String(resource.intent || "")), "R4 必填 intent", "R4 required intent");
    check(checks, "medication[x]", "R4_REQUIRED", hasMedication(resource), "R4 必填 medicationCodeableConcept/Reference", "R4 required medication[x]");
    check(checks, "subject", "R4_REQUIRED", isObj(resource.subject), "R4 必填 subject 受試者參照", "R4 required subject reference");
    check(checks, "medication.coding", "TW_CORE_MUST_SUPPORT", hasCoding(resource.medicationCodeableConcept), "TW Core 藥品標準碼（NHI/ATC/RxNorm）", "Structured medication coding[] (NHI/ATC/RxNorm)");
    check(checks, "authoredOn", "TW_CORE_MUST_SUPPORT", hasStr(resource.authoredOn), "TW Core 開立時間 authoredOn", "TW Core authoredOn timestamp");
    check(checks, "dosage/dispense", "TW_CORE_MUST_SUPPORT", hasArr(resource.dosageInstruction) || isObj(resource.dispenseRequest), "TW Core 劑量或給藥天數欄位", "dosageInstruction or dispenseRequest");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "MedicationRequest-twcore"), "TW Core MedicationRequest Profile", "TW Core MedicationRequest profile URL");
  } else if (rt === "MedicationStatement") {
    check(checks, "status", "R4_REQUIRED", hasStr(resource.status), "R4 必填 status", "R4 required status");
    check(checks, "medication[x]", "R4_REQUIRED", hasMedication(resource), "R4 必填 medication[x]", "R4 required medication[x]");
    check(checks, "subject", "R4_REQUIRED", isObj(resource.subject), "R4 必填 subject", "R4 required subject");
    check(checks, "effective[x]", "TW_CORE_MUST_SUPPORT", hasStr(resource.effectiveDateTime) || isObj(resource.effectivePeriod), "TW Core 用藥期間 effective[x]", "TW Core effectiveDateTime/Period");
    check(checks, "medication.coding", "TW_CORE_MUST_SUPPORT", hasCoding(resource.medicationCodeableConcept), "TW Core 藥品標準碼 coding[]", "Structured medication coding[]");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "MedicationStatement-twcore"), "TW Core MedicationStatement Profile", "TW Core MedicationStatement profile URL");
  } else if (rt === "MedicationAdministration") {
    check(checks, "status", "R4_REQUIRED", hasStr(resource.status), "R4 必填 status", "R4 required status");
    check(checks, "medication[x]", "R4_REQUIRED", hasMedication(resource), "R4 必填 medication[x]", "R4 required medication[x]");
    check(checks, "subject", "R4_REQUIRED", isObj(resource.subject), "R4 必填 subject", "R4 required subject");
    check(checks, "effective[x]", "R4_REQUIRED", hasStr(resource.effectiveDateTime) || isObj(resource.effectivePeriod), "R4 必填給藥時間 effective[x]", "R4 required effective[x]");
    check(checks, "request", "TW_CORE_MUST_SUPPORT", isObj(resource.request), "連結原始醫囑 request 參照", "Linked MedicationRequest reference");
  } else if (rt === "Encounter") {
    check(checks, "status", "R4_REQUIRED", hasStr(resource.status), "R4 必填 status", "R4 required status");
    check(checks, "class", "R4_REQUIRED", isObj(resource.class) && hasStr(resource.class.code), "R4 必填就醫類別 class.code", "R4 required Encounter.class.code");
    check(checks, "subject", "TW_CORE_MUST_SUPPORT", isObj(resource.subject), "TW Core subject 參照", "TW Core subject reference");
    check(checks, "location[]", "TW_CORE_MUST_SUPPORT", hasArr(resource.location), "ADT 轉床軌跡 location[]", "ADT transfer chain location[]");
    check(checks, "period", "TW_CORE_MUST_SUPPORT", isObj(resource.period) || hasArr(resource.location), "就醫或轉床起訖時間 period", "Encounter or location period");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "Encounter-twcore"), "TW Core Encounter Profile", "TW Core Encounter profile URL");
  } else if (rt === "Condition") {
    check(checks, "subject", "R4_REQUIRED", isObj(resource.subject), "R4 必填 subject", "R4 required subject");
    check(checks, "code", "R4_REQUIRED", isObj(resource.code), "R4 必填診斷 code", "R4 required Condition.code");
    check(checks, "code.coding", "TW_CORE_MUST_SUPPORT", hasCoding(resource.code), "TW Core ICD-10-CM / SNOMED 診斷碼", "TW Core ICD-10-CM / SNOMED coding[]");
    check(checks, "clinicalStatus", "TW_CORE_MUST_SUPPORT", isObj(resource.clinicalStatus), "TW Core 臨床狀態 clinicalStatus", "TW Core clinicalStatus");
    check(checks, "onset/recorded", "TW_CORE_MUST_SUPPORT", hasStr(resource.onsetDateTime) || hasStr(resource.recordedDate), "發病或紀錄日（區分 MH/AE）", "onsetDateTime or recordedDate");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "Condition-twcore"), "TW Core Condition Profile", "TW Core Condition profile URL");
  } else if (rt === "Observation") {
    check(checks, "status", "R4_REQUIRED", hasStr(resource.status), "R4 必填 status", "R4 required status");
    check(checks, "code", "R4_REQUIRED", isObj(resource.code), "R4 必填檢驗項目 code", "R4 required Observation.code");
    check(checks, "code.coding", "TW_CORE_MUST_SUPPORT", hasCoding(resource.code), "TW Core LOINC 項目編碼", "TW Core LOINC coding[]");
    check(checks, "subject", "TW_CORE_MUST_SUPPORT", isObj(resource.subject), "TW Core subject 參照", "TW Core subject reference");
    check(checks, "effective[x]", "TW_CORE_MUST_SUPPORT", hasStr(resource.effectiveDateTime) || hasStr(resource.issued) || isObj(resource.effectivePeriod), "檢驗採檢時間 effective[x]", "effectiveDateTime / issued");
    check(checks, "value/component", "TW_CORE_MUST_SUPPORT", isObj(resource.valueQuantity) || hasStr(resource.valueString) || hasArr(resource.component), "檢驗數值 value[x] 或 component[]", "Observation value[x] or component[]");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "Observation"), "TW Core Observation Profile", "TW Core Observation profile URL");
  } else if (rt === "DocumentReference") {
    const content = Array.isArray(resource.content) ? resource.content : [];
    const firstAtt = content.length > 0 && isObj(content[0]) && isObj(content[0].attachment) ? content[0].attachment : null;
    check(checks, "status", "R4_REQUIRED", hasStr(resource.status), "R4 必填 status", "R4 required status");
    check(checks, "content[].attachment", "R4_REQUIRED", Boolean(firstAtt && (hasStr(firstAtt.data) || hasStr(firstAtt.url))), "R4 必填 content[].attachment (data/url)", "R4 required content[].attachment (data/url)");
    check(checks, "type", "TW_CORE_MUST_SUPPORT", isObj(resource.type), "TW Core 文件類型 type", "TW Core DocumentReference.type");
    check(checks, "subject", "TW_CORE_MUST_SUPPORT", isObj(resource.subject), "TW Core subject 參照", "TW Core subject reference");
    check(checks, "date", "TW_CORE_MUST_SUPPORT", hasStr(resource.date), "病歷建立日期 date", "DocumentReference.date");
    check(checks, "attachment.contentType", "TW_CORE_MUST_SUPPORT", Boolean(firstAtt && hasStr(firstAtt.contentType)), "附件 MIME 類型 contentType", "Attachment MIME contentType");
    check(checks, "meta.profile", "TW_CORE_MUST_SUPPORT", hasProfile(resource, "DocumentReference-twcore"), "TW Core DocumentReference Profile", "TW Core DocumentReference profile URL");
  } else {
    check(checks, "resourceType", "TW_CORE_MUST_SUPPORT", false, `未支援之資源類型：${rt}`, `Unsupported resourceType: ${rt}`);
  }

  const r4Checks = checks.filter((c) => c.level === "R4_REQUIRED");
  const msChecks = checks.filter((c) => c.level === "TW_CORE_MUST_SUPPORT");
  const r4ErrorCount = r4Checks.filter((c) => !c.passed).length;
  const mustSupportMissingCount = msChecks.filter((c) => !c.passed).length;

  return {
    resourceType: rt,
    resourceId,
    r4Valid: r4ErrorCount === 0,
    twCoreMustSupportScore: msChecks.length - mustSupportMissingCount,
    twCoreMustSupportTotal: msChecks.length,
    r4ErrorCount,
    mustSupportMissingCount,
    checks,
  };
}

export function validateTwCoreBundle(input: unknown): TwCoreBundleValidationReport {
  let resources: unknown[] = [];
  if (Array.isArray(input)) {
    resources = input;
  } else if (isObj(input) && input.resourceType === "Bundle" && Array.isArray(input.entry)) {
    resources = input.entry
      .map((e) => (isObj(e) ? e.resource : null))
      .filter((r): r is Rec => r !== null);
  } else if (isObj(input)) {
    resources = [input];
  }

  const results = resources.map((r) => validateTwCoreResource(r));
  return {
    totalResources: results.length,
    r4ValidResources: results.filter((r) => r.r4Valid).length,
    totalR4Errors: results.reduce((sum, r) => sum + r.r4ErrorCount, 0),
    totalMustSupportMissing: results.reduce((sum, r) => sum + r.mustSupportMissingCount, 0),
    results,
  };
}
