import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LONGITUDINAL_CASES,
  RowEditDraft,
  createInitialWorkspaceState,
  patientWorkspaceReducer,
  validateAndDiffRowEdit,
} from "../index";
import type { SmartFhirLoadedPatient } from "../../engine/smartFhirClient";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKBENCH_PATH = resolve(HERE, "../../components/InteractiveWorkbench.tsx");

describe("patientWorkspaceReducer", () => {
  it("loads another longitudinal case while preserving carryoverMode", () => {
    const initial = createInitialWorkspaceState(LONGITUDINAL_CASES[0]);
    const splitState = patientWorkspaceReducer(initial, { type: "SET_CARRYOVER_MODE", payload: "split" });
    const switched = patientWorkspaceReducer(splitState, { type: "LOAD_CASE", payload: LONGITUDINAL_CASES[1] });

    expect(switched.activeCaseId).toBe(LONGITUDINAL_CASES[1].id);
    expect(switched.patientCode).toBe(LONGITUDINAL_CASES[1].patient_code);
    expect(switched.carryoverMode).toBe("split");
    expect(switched.externalSourceMeta).toBeNull();
    expect(switched.csvSubjects).toEqual([]);
  });

  it("enforces single-subject isolation and wipes prior SOAP/EHR tables on CSV load", () => {
    const initial = createInitialWorkspaceState(LONGITUDINAL_CASES[0]);
    expect(initial.clinicalNote.length).toBeGreaterThan(20);
    expect(initial.diagnoses.length).toBeGreaterThan(0);

    const next = patientWorkspaceReducer(initial, {
      type: "LOAD_CSV_SUBJECT",
      payload: {
        subjects: [
          {
            maskedCode: "STUDY-CSV-ANON-001",
            orders: [
              {
                order_id: "CSV-1",
                drug_name_raw: "Norvasc 5mg",
                dose: "5 mg",
                frequency: "QD",
                route: "PO",
                start_date: "2026-01-10",
                days_supply: 28,
                care_setting: "OPD",
                prescriber_dept: "Cardiology",
              },
            ],
          },
          {
            maskedCode: "STUDY-CSV-ANON-002",
            orders: [
              {
                order_id: "CSV-2",
                drug_name_raw: "Glucophage 500mg",
                dose: "500 mg",
                frequency: "BID",
                route: "PO",
                start_date: "2026-02-01",
                days_supply: 30,
                care_setting: "OPD",
                prescriber_dept: "Endocrinology",
              },
            ],
          },
        ],
        subjectIdx: 0,
        fileName: "cohort.csv",
        detectedFormat: "standard",
        totalRows: 2,
        skippedRows: 0,
        lang: "zh",
      },
    });

    expect(next.activeCaseId).toBe("custom-csv");
    expect(next.patientCode).toBe("STUDY-CSV-ANON-001");
    expect(next.clinicalNote).toBe("");
    expect(next.adtTransfers).toEqual([]);
    expect(next.diagnoses).toEqual([]);
    expect(next.labsVitals).toEqual([]);
    expect(next.emarRecords).toEqual([]);
    expect(next.dispenseRecords).toEqual([]);
    expect(next.protocolConfig.protocol_id).toBe("CUSTOM-CSV-2026");
    expect(next.protocolConfig.study_drug_keywords).toEqual([]);
    expect(next.trialDay1).toBe("2026-01-10");
    expect(next.uploadNotice).toContain("2 位受試者");
  });

  it("loads live SMART on FHIR payload and resets protocolConfig to neutral external config", () => {
    const initial = createInitialWorkspaceState(LONGITUDINAL_CASES[0]);
    const mockSmart: SmartFhirLoadedPatient = {
      iss: "https://launch.smarthealthit.org/v/r4/fhir",
      maskedSubjectCode: "SMART-ANON-0042",
      demographicsZh: "女 · 62歲",
      demographicsEn: "Female · 62y",
      clinicalCourseZh: "測試歷程",
      clinicalCourseEn: "Test course",
      trialDay1: "2026-03-01",
      orders: [],
      adtTransfers: [],
      emarRecords: [],
      dispenseRecords: [],
      diagnoses: [],
      labsVitals: [],
      procedures: [],
      allergies: [],
      clinicalNote: "",
      rawCounts: {
        medicationRequests: 3,
        medicationAdministrations: 2,
        dispenses: 1,
        encounters: 2,
        conditions: 4,
        observations: 5,
        procedures: 0,
        allergies: 1,
      },
    };

    const next = patientWorkspaceReducer(initial, { type: "LOAD_SMART_FHIR", payload: mockSmart });
    expect(next.activeCaseId).toBe("live-smart-fhir");
    expect(next.patientCode).toBe("SMART-ANON-0042");
    expect(next.protocolConfig.protocol_id).toBe("SMART-FHIR-2026");
    expect(next.externalSourceMeta?.kind).toBe("smart-fhir");
  });

  it("toggles and adds custom pre-meds idempotently in uppercase", () => {
    let state = createInitialWorkspaceState(LONGITUDINAL_CASES[0]);
    state = patientWorkspaceReducer(state, { type: "ADD_CUSTOM_PREMED", payload: "  cetirizine " });
    expect(state.protocolConfig.premed_ingredients).toContain("CETIRIZINE");

    const countBefore = state.protocolConfig.premed_ingredients.length;
    state = patientWorkspaceReducer(state, { type: "ADD_CUSTOM_PREMED", payload: "CETIRIZINE" });
    expect(state.protocolConfig.premed_ingredients.length).toBe(countBefore);

    state = patientWorkspaceReducer(state, { type: "TOGGLE_PREMED", payload: "cetirizine" });
    expect(state.protocolConfig.premed_ingredients).not.toContain("CETIRIZINE");
  });
});

describe("validateAndDiffRowEdit", () => {
  const baseRow = {
    finalCmdecod: "AMLODIPINE",
    finalAtc: "C08CA01",
    finalDose: "5 mg",
    finalFreq: "QD",
    finalRoute: "PO",
    finalIndication: "Hypertension",
    finalLinkage: "MH" as const,
    finalStart: "2025-01-10",
    finalEnd: "2025-03-10",
    finalOngoing: "N" as const,
  };

  const baseDraft: RowEditDraft = {
    cmdecod: "AMLODIPINE",
    cmclascd: "C08CA01",
    cmdose: "5 mg",
    cmdosfrq: "QD",
    cmroute: "PO",
    indication: "Hypertension",
    linkage: "MH",
    cmstdtc: "2025-01-10",
    cmendtc: "2025-03-10",
  };

  it("returns empty diffs when draft matches current row", () => {
    const res = validateAndDiffRowEdit(baseRow, baseDraft, "en");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.diffs).toEqual([]);
    }
  });

  it("normalizes ROC & partial dates and produces precise field diffs", () => {
    const res = validateAndDiffRowEdit(
      baseRow,
      {
        ...baseDraft,
        cmdose: "10 mg",
        linkage: "AE",
        cmstdtc: "114/01/15",
        cmendtc: "2025-04",
      },
      "zh"
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nextFields.cmstdtc).toBe("2025-01-15");
      expect(res.nextFields.cmendtc).toBe("2025-04");
      expect(res.diffs).toContain("CMDOSE: 5 mg -> 10 mg");
      expect(res.diffs).toContain("LINK: MH -> AE");
      expect(res.diffs).toContain("CMSTDTC: 2025-01-10 -> 2025-01-15");
      expect(res.diffs).toContain("CMENDTC: 2025-03-10 -> 2025-04");
    }
  });

  it("rejects invalid dates and end date preceding start date", () => {
    const badStart = validateAndDiffRowEdit(baseRow, { ...baseDraft, cmstdtc: "not-a-date" }, "en");
    expect(badStart.ok).toBe(false);

    const inverted = validateAndDiffRowEdit(
      baseRow,
      { ...baseDraft, cmstdtc: "2025-05-10", cmendtc: "2025-05-01" },
      "en"
    );
    expect(inverted.ok).toBe(false);
    if (!inverted.ok) {
      expect(inverted.error).toContain("CMENDTC");
    }
  });

  it("clears cmendtc automatically when row is marked ONGOING", () => {
    const ongoingRow = { ...baseRow, finalOngoing: "Y" as const, finalEnd: "" };
    const res = validateAndDiffRowEdit(ongoingRow, { ...baseDraft, cmendtc: "2025-09-01" }, "en");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nextFields.cmendtc).toBe("");
    }
  });
});

describe("InteractiveWorkbench decomposition guard", () => {
  it("keeps InteractiveWorkbench.tsx as a <= 180 line pure container with zero useState calls", () => {
    const src = readFileSync(WORKBENCH_PATH, "utf8");
    const lineCount = src.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(180);
    expect(src).not.toMatch(/\buseState\b/);
  });
});
