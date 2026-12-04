import { describe, expect, it } from "vitest";
import longitudinalCases from "../../data/longitudinalCases.json";
import {
  SDTM_CM_COLUMNS,
  SUPPCM_QNAM_SPECS,
  SdtmCmInputRow,
  TrialProtocolConfig,
  buildDatasetJsonV11,
  buildSdtmPackage,
  classifyDiagnosesByTrialDay1,
  computeStudyDay,
  reconcileOrdersTS,
  serializeCmCsv,
  serializeRelrecCsv,
  serializeSuppcmCsv,
  validateSdtmPackage,
  validateTwCoreBundle,
  validateTwCoreResource,
} from "../index";
import {
  buildSmartScopes,
  detectSmartUrlMode,
  extractDoseAndFreq,
  extractStructuredMedName,
  fhirGetAllPages,
  transformConditions,
  transformDocumentReferences,
  transformEncountersToAdt,
  transformMedicationStatements,
  transformObservations,
} from "../../adapters";

describe("CDISC SDTM IG v3.4 Exporter & 12-Rule Mini Pinnacle 21 Validator", () => {
  it("computes Study Days strictly without Day 0", () => {
    expect(computeStudyDay("2026-03-01", "2026-03-01")).toBe(1);
    expect(computeStudyDay("2026-02-28", "2026-03-01")).toBe(-1);
    expect(computeStudyDay("2026-03-02", "2026-03-01")).toBe(2);
    expect(computeStudyDay("2026-02-20", "2026-03-01")).toBe(-9);
    expect(computeStudyDay("2026-02", "2026-03-01")).toBe("");
  });

  it("exports 26-column CM, 7-QNAM SUPPCM, RELREC (RELTYPE=''), Dataset-JSON v1.1 and passes 12/12 on all 4 longitudinal cases", () => {
    expect(SDTM_CM_COLUMNS.length).toBe(26);
    expect(SUPPCM_QNAM_SPECS.length).toBe(7);

    for (const lc of longitudinalCases) {
      const syncedDx = classifyDiagnosesByTrialDay1(lc.diagnoses_icd10, lc.trial_day1);
      const res = reconcileOrdersTS(lc.orders, lc.trial_day1, "carryover", {
        adt_transfers: lc.adt_transfers,
        emar_records: lc.emar_records,
        dispense_records: lc.dispense_records || [],
        diagnoses_icd10: syncedDx,
        labs_vitals: lc.labs_vitals,
        procedures: lc.procedures || [],
        allergies: lc.allergies || [],
        protocol_config: lc.protocol_config as TrialProtocolConfig,
      });

      const rows: SdtmCmInputRow[] = res.edc_proposals.map((p) => ({
        edc_id: p.edc_id,
        cmtrt: p.cmtrt,
        cmclas: p.cmclas,
        rxcui: p.rxcui,
        prior_to_trial_day1: p.prior_to_trial_day1,
        ctcae_grade: p.ctcae_grade,
        is_prohibited: p.is_prohibited,
        sae_hospitalization_alert: p.sae_hospitalization_alert,
        leftover_days: p.leftover_days,
        source_order_ids: p.source_order_ids,
        finalCmdecod: p.cmdecod,
        finalAtc: p.cmclascd,
        finalDose: p.cmdose,
        finalFreq: p.cmdosfrq,
        finalRoute: p.cmroute,
        finalIndication: p.structured_indication_hint || p.default_indication,
        finalLinkage:
          p.triage_category === "PENDING_PI_CS_NCS" ? "PENDING_PI" : p.triage_category,
        finalStart: p.cmstdtc,
        finalEnd: p.cmendtc,
        finalOngoing: p.cmongo,
      }));

      const pkg = buildSdtmPackage({
        studyId: lc.protocol_config.protocol_id,
        usubjid: lc.patient_code,
        rfstdtc: lc.trial_day1,
        rows,
      });

      const report = validateSdtmPackage(pkg);
      const failedRules = report.rules.filter((r) => !r.passed).map((r) => `${r.ruleId}: ${r.violations.join("; ")}`);
      expect(failedRules, `Case ${lc.id} failed SDTM rules`).toEqual([]);
      expect(report.passedCount).toBe(12);
      expect(report.totalRules).toBe(12);
      expect(report.allPassed).toBe(true);

      // Verify CSV column counts
      expect(serializeCmCsv(pkg).split("\n")[0].split(",").length).toBe(26);
      expect(serializeSuppcmCsv(pkg).split("\n")[0].split(",").length).toBe(10);
      expect(serializeRelrecCsv(pkg).split("\n")[0].split(",").length).toBe(7);

      // Verify RELREC strictly uses RELTYPE=""
      for (const rr of pkg.relrec) {
        expect(rr.RELTYPE).toBe("");
      }

      // Verify Dataset-JSON v1.1 envelope
      const dsJson = buildDatasetJsonV11(pkg, "2026-03-20T00:00:00Z");
      expect(dsJson.datasetJSONVersion).toBe("1.1.0");
      expect(dsJson.clinicalData.itemGroupData["IG.CM"].columns.length).toBe(26);
      expect(dsJson.clinicalData.itemGroupData["IG.SUPPCM"].records).toBe(pkg.suppcm.length);
      expect(dsJson.clinicalData.itemGroupData["IG.RELREC"].records).toBe(pkg.relrec.length);
    }
  });

  it("catches negative violations across all 12 SDTM rules (SD0001–SD0012)", () => {
    const basePkg = buildSdtmPackage({
      studyId: "STUDY-NEG",
      usubjid: "SUBJ-NEG-01",
      rfstdtc: "2026-03-01",
      rows: [
        {
          edc_id: "EDC-1",
          cmtrt: "Norvasc 5mg",
          cmclas: "Calcium channel blockers",
          rxcui: "17767",
          prior_to_trial_day1: true,
          ctcae_grade: null,
          leftover_days: 0,
          source_order_ids: ["ORD-1"],
          finalCmdecod: "AMLODIPINE",
          finalAtc: "C08CA01",
          finalDose: "5 mg",
          finalFreq: "QD",
          finalRoute: "PO",
          finalIndication: "Hypertension",
          finalLinkage: "MH",
          finalStart: "2026-02-20",
          finalEnd: "2026-03-20",
          finalOngoing: "N",
        },
      ],
    });
    expect(validateSdtmPackage(basePkg).allPassed).toBe(true);

    // Corrupt every single rule intentionally
    const broken = structuredClone(basePkg);
    broken.cm[0].CMDECOD = ""; // SD0001
    broken.cm.push({ ...broken.cm[0], CMDECOD: "AMLODIPINE" }); // SD0002 duplicate CMSEQ=1
    broken.cm[0].CMSTDY = 0; // SD0003 Study Day 0
    broken.cm[0].CMSTDTC = "2026-02-30"; // SD0004 invalid calendar date
    broken.cm[1].CMSTDTC = "2026-04-10";
    broken.cm[1].CMENDTC = "2026-04-01"; // SD0005 end < start
    broken.cm[0].CMDOSTXT = "5 mg"; // SD0006 mutual exclusivity violated
    broken.cm[0].CMROUTE = "BOGUS_ROUTE"; // SD0007
    broken.cm[0].CMDOSU = "tablets"; // SD0008
    broken.cm[0].CMENRTPT = "ONGOING"; // SD0009 ongoing with non-empty CMENDTC
    broken.cm[0].CMSTTPT = ""; // SD0010 mismatched CMSTRTPT/CMSTTPT
    broken.suppcm[0].QNAM = "TOO_LONG_QNAM"; // SD0011
    broken.relrec[0].RELTYPE = "ONE"; // SD0012 non-empty RELTYPE

    const report = validateSdtmPackage(broken);
    expect(report.passedCount).toBe(0);
    expect(report.errorCount).toBe(12);
    expect(report.rules.every((r) => !r.passed)).toBe(true);
  });
});

describe("HL7 FHIR R4 × TW Core IG Live Validator", () => {
  it("validates compliant TW Core resources and catches missing R4 required & Must-Support elements", () => {
    const validMr = {
      resourceType: "MedicationRequest",
      id: "mr-1",
      meta: { profile: ["https://twcore.mohw.gov.tw/ig/twcore/StructureDefinition/MedicationRequest-twcore"] },
      status: "active",
      intent: "order",
      subject: { reference: "Patient/1" },
      medicationCodeableConcept: {
        coding: [{ system: "http://www.whocc.no/atc", code: "N02BE01", display: "ACETAMINOPHEN" }],
      },
      authoredOn: "2026-03-15",
      dispenseRequest: { expectedSupplyDuration: { value: 5, unit: "d" } },
    };
    const resOk = validateTwCoreResource(validMr);
    expect(resOk.r4Valid).toBe(true);
    expect(resOk.r4ErrorCount).toBe(0);
    expect(resOk.mustSupportMissingCount).toBe(0);

    // Missing R4 required `intent` and TW Core `meta.profile`
    const brokenMr = { resourceType: "MedicationRequest", id: "mr-bad", status: "active", subject: { reference: "Patient/1" } };
    const resBad = validateTwCoreResource(brokenMr);
    expect(resBad.r4Valid).toBe(false);
    expect(resBad.checks.find((c) => c.path === "intent")?.passed).toBe(false);
    expect(resBad.checks.find((c) => c.path === "medication[x]")?.passed).toBe(false);

    const bundleReport = validateTwCoreBundle({
      resourceType: "Bundle",
      entry: [{ resource: validMr }, { resource: brokenMr }],
    });
    expect(bundleReport.totalResources).toBe(2);
    expect(bundleReport.r4ValidResources).toBe(1);
    expect(bundleReport.totalR4Errors).toBe(2);
  });
});

describe("SMART on FHIR R4 Upgraded Client & Transformers", () => {
  it("follows Bundle.link[relation='next'] pagination and blocks untrusted next URLs", async () => {
    const pages: Record<string, any> = {
      "https://launch.smarthealthit.org/v/r4/fhir/MedicationRequest?patient=p1&_count=2": {
        resourceType: "Bundle",
        link: [{ relation: "next", url: "https://launch.smarthealthit.org/v/r4/fhir/MedicationRequest?page=2" }],
        entry: [{ resource: { resourceType: "MedicationRequest", id: "1" } }],
      },
      "https://launch.smarthealthit.org/v/r4/fhir/MedicationRequest?page=2": {
        resourceType: "Bundle",
        entry: [{ resource: { resourceType: "MedicationRequest", id: "2" } }],
      },
    };
    const mockFetch = (async (url: string) => ({
      ok: true,
      json: async () => pages[url],
    })) as unknown as typeof fetch;

    const all = await fhirGetAllPages(
      "https://launch.smarthealthit.org/v/r4/fhir",
      "MedicationRequest?patient=p1&_count=2",
      "tok",
      { fetchFn: mockFetch }
    );
    expect(all.map((r) => r.id)).toEqual(["1", "2"]);

    // Evil phishing next-page link MUST throw before fetch is invoked for page 2
    const calledUrls: string[] = [];
    const evilFetch = (async (url: string) => {
      calledUrls.push(url);
      return {
        ok: true,
        json: async () => ({
          resourceType: "Bundle",
          link: [{ relation: "next", url: "https://evil-exfil.example.com/steal-token" }],
          entry: [{ resource: { resourceType: "MedicationRequest", id: "1" } }],
        }),
      };
    }) as unknown as typeof fetch;

    await expect(
      fhirGetAllPages("https://launch.smarthealthit.org/v/r4/fhir", "MedicationRequest?patient=p1", "secret-tok", {
        fetchFn: evilFetch,
      })
    ).rejects.toThrow(/Untrusted FHIR pagination next link/i);
    expect(calledUrls).toEqual(["https://launch.smarthealthit.org/v/r4/fhir/MedicationRequest?patient=p1"]);
  });

  it("supports EHR Launch and Standalone Launch URL detection & scopes", () => {
    expect(detectSmartUrlMode("?iss=https://launch.smarthealthit.org/v/r4/fhir&launch=abc")).toBe("ehr-launch");
    expect(detectSmartUrlMode("?iss=https://launch.smarthealthit.org/v/r4/fhir")).toBe("standalone-launch");
    expect(detectSmartUrlMode("?code=xyz&state=123")).toBe("callback");
    expect(detectSmartUrlMode("")).toBe("none");

    const standaloneScopes = buildSmartScopes("standalone");
    expect(standaloneScopes).toContain("launch/patient");
    expect(standaloneScopes).toContain("patient/MedicationStatement.read");
    expect(standaloneScopes).toContain("patient/DocumentReference.read");
  });

  it("reads coding[] directly, removes injection->STAT guess, expands Encounter.location[], and decodes DocumentReference", () => {
    // 1. Direct RxNorm / ATC coding lookup & NO injection -> STAT guess!
    const mrInj = {
      medicationCodeableConcept: {
        text: "Ceftriaxone 1g Injection",
        coding: [{ system: "http://www.whocc.no/atc", code: "J01DD04", display: "CEFTRIAXONE" }],
      },
      dosageInstruction: [{ doseAndRate: [{ doseQuantity: { value: 1, unit: "g" } }] }],
    };
    expect(extractStructuredMedName(mrInj)).toContain("Ceftriaxone");
    const parsedInj = extractDoseAndFreq(mrInj.dosageInstruction, "Ceftriaxone 1g Injection");
    expect(parsedInj.freq).toBe(""); // MUST NOT guess STAT!
    expect(parsedInj.route).toBe("IV");

    // 2. MedicationStatement ingestion
    const stmts = transformMedicationStatements([
      {
        resourceType: "MedicationStatement",
        id: "ms-10",
        status: "active",
        medicationCodeableConcept: {
          coding: [{ system: "http://www.nlm.nih.gov/research/umls/rxnorm", code: "17767" }],
        },
        effectivePeriod: { start: "2026-01-10", end: "2026-02-09" },
      },
      { resourceType: "MedicationStatement", id: "ms-skip", status: "not-taken", effectiveDateTime: "2026-01-10" },
    ]);
    expect(stmts.length).toBe(1);
    expect(stmts[0].order_id).toBe("FHIR-STMT-ms-10");
    expect(stmts[0].drug_name_raw).toBe("AMLODIPINE");
    expect(stmts[0].days_supply).toBe(31);

    // 3. Encounter.location[] bed-transfer chain + DISCHARGE expansion
    const adt = transformEncountersToAdt([
      {
        resourceType: "Encounter",
        status: "finished",
        class: { code: "IMP" },
        period: { start: "2026-03-14T21:15:00+08:00", end: "2026-03-21T14:00:00+08:00" },
        location: [
          { location: { display: "Emergency Department" }, period: { start: "2026-03-14T21:15:00+08:00", end: "2026-03-15T02:30:00+08:00" } },
          { location: { display: "Ward 5A" }, period: { start: "2026-03-15T02:30:00+08:00", end: "2026-03-15T10:15:00+08:00" } },
          { location: { display: "Oncology Ward 8B" }, period: { start: "2026-03-15T10:15:00+08:00", end: "2026-03-21T14:00:00+08:00" } },
        ],
      },
    ]);
    expect(adt.map((e) => e.event_type)).toEqual(["ER_ADMIT", "BED_TRANSFER", "BED_TRANSFER", "DISCHARGE"]);

    // 4. DocumentReference UTF-8 base64 decoding (including Traditional Chinese)
    const zhNote = "病人因急性泌尿道感染發燒 38.8°C 給予退燒藥。";
    const b64Zh = Buffer.from(zhNote, "utf-8").toString("base64");
    const docs = transformDocumentReferences([
      {
        resourceType: "DocumentReference",
        status: "current",
        date: "2026-03-14T21:30:00+08:00",
        type: { text: "ER Progress Note" },
        content: [{ attachment: { contentType: "text/plain; charset=utf-8", data: b64Zh } }],
      },
    ]);
    expect(docs.length).toBe(1);
    expect(docs[0]).toContain("急性泌尿道感染");

    // 5. Condition ICD-10-CM coding priority & Observation LOINC °F->°C
    const dx = transformConditions(
      [
        {
          resourceType: "Condition",
          onsetDateTime: "2026-03-14",
          code: {
            coding: [
              { system: "http://snomed.info/sct", code: "68566005", display: "Urinary tract infectious disease" },
              { system: "http://hl7.org/fhir/sid/icd-10-cm", code: "N39.0", display: "Urinary tract infection" },
            ],
          },
        },
      ],
      "2026-03-01"
    );
    expect(dx[0].icd10).toBe("N39.0");
    expect(dx[0].status).toBe("NEW_AE");

    const obs = transformObservations([
      {
        resourceType: "Observation",
        effectiveDateTime: "2026-03-14",
        code: { coding: [{ system: "http://loinc.org", code: "8310-5", display: "Body temperature" }] },
        valueQuantity: { value: 98.6, unit: "degF" },
      },
      {
        resourceType: "Observation",
        effectiveDateTime: "2026-03-14",
        code: { coding: [{ system: "http://loinc.org", code: "8310-5", display: "Body temperature" }] },
        valueQuantity: { value: 101.8, unit: "degF" },
      },
    ]);
    expect(obs[0].flag).toBe("NORMAL");
    expect(obs[1].flag).toBe("HIGH");
  });
});
