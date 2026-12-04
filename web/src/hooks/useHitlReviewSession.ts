/**
 * Atomic Hook 2: HITL Review Session (CRN draft confirmation/revocation, stable row_key overrides,
 * synchronous audit logging, pure row-edit validator, and CDISC SDTM / FHIR / Audit exports).
 *
 * Notice: editDraft & editError are NOT stored here — they live inside each EdcReviewRow so
 * typing in a single row NEVER re-renders sibling rows or the outer workbench!
 */

import { useCallback, useMemo, useRef, useState } from "react";
import {
  AdtTransfer,
  LabVitalRecord,
  ProposedEdcRow,
  RawOrderInput,
  ReconciliationResult,
  TrialProtocolConfig,
  normalizeCdiscUnit,
  parseDose,
  parseFrequency,
  parsePartialOrFullDate,
  sanitizeCmindcForExport,
  toCdiscFreqCode,
  toCdiscRoute,
} from "../domain";
import { csvCell, downloadTextFile } from "../adapters";
import { FeatureAttribution, LOCAL_MODEL_METADATA, predictConMedContext } from "../engine/localNlpModel";
import { Lang } from "../i18n/translations";

export type EdcLinkageType = "AE" | "NCS" | "PENDING_PI" | "MH" | "PROPHYLAXIS";

export interface HitlOverride {
  approved: boolean;
  cmdecod?: string;
  cmclascd?: string;
  cmdose?: string;
  cmdosfrq?: string;
  cmroute?: string;
  indication?: string;
  linkage?: EdcLinkageType;
  cmstdtc?: string;
  cmendtc?: string;
  cmongo?: "Y" | "N";
}

export interface RowEditDraft {
  cmdecod: string;
  cmclascd: string;
  cmdose: string;
  cmdosfrq: string;
  cmroute: string;
  indication: string;
  linkage: EdcLinkageType;
  cmstdtc: string;
  cmendtc: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  edc_id: string;
  cmdecod: string;
  action: "APPROVE" | "UNAPPROVE" | "EDIT" | "TOGGLE_ONGOING";
  detail: string;
}

export interface EnrichedEdcRow extends ProposedEdcRow {
  aiIndication: string;
  aiIndicationConf: number;
  indicationTopFeatures: FeatureAttribution[];
  aiLinkage: EdcLinkageType;
  aiLinkageConf: number;
  linkageProbs: Record<string, number>;
  linkageTopFeatures: FeatureAttribution[];
  linkageIntercept: number;
  linkageWinningLogit: number;
  evidenceSentence: string;
  finalCmdecod: string;
  finalAtc: string;
  finalDose: string;
  finalFreq: string;
  finalRoute: string;
  finalIndication: string;
  finalLinkage: EdcLinkageType;
  finalStart: string;
  finalEnd: string;
  finalOngoing: "Y" | "N";
  approved: boolean;
}

/** Pure validation & diff builder for Stage 4 inline row editing (directly unit-testable). */
export function validateAndDiffRowEdit(
  row: Pick<
    EnrichedEdcRow,
    | "finalCmdecod"
    | "finalAtc"
    | "finalDose"
    | "finalFreq"
    | "finalRoute"
    | "finalIndication"
    | "finalLinkage"
    | "finalStart"
    | "finalEnd"
    | "finalOngoing"
  >,
  draft: RowEditDraft,
  lang: Lang
): { ok: true; nextFields: Omit<HitlOverride, "approved">; diffs: string[] } | { ok: false; error: string } {
  const parsedStart = parsePartialOrFullDate(draft.cmstdtc);
  if (Number.isNaN(parsedStart.anchorDt.getTime())) {
    return {
      ok: false,
      error:
        lang === "zh"
          ? "起始日格式無效，請輸入合法 ISO-8601 日期（YYYY-MM-DD、YYYY-MM 或 YYYY）。"
          : "Invalid start date. Use valid ISO-8601 (YYYY-MM-DD, YYYY-MM, or YYYY).",
    };
  }

  let normalizedEnd = "";
  if (row.finalOngoing !== "Y" && draft.cmendtc.trim()) {
    const parsedEnd = parsePartialOrFullDate(draft.cmendtc);
    if (Number.isNaN(parsedEnd.anchorDt.getTime())) {
      return {
        ok: false,
        error:
          lang === "zh"
            ? "結束日格式無效，請輸入合法 ISO-8601 日期（YYYY-MM-DD、YYYY-MM 或 YYYY）。"
            : "Invalid end date. Use valid ISO-8601 (YYYY-MM-DD, YYYY-MM, or YYYY).",
      };
    }
    if (!parsedStart.isPartial && !parsedEnd.isPartial && parsedEnd.anchorDt < parsedStart.anchorDt) {
      return {
        ok: false,
        error:
          lang === "zh"
            ? "結束日（CMENDTC）不可早於起始日（CMSTDTC）。"
            : "End date (CMENDTC) cannot precede start date (CMSTDTC).",
      };
    }
    normalizedEnd = parsedEnd.isoDisplay;
  }

  const nextDecod = draft.cmdecod.trim().toUpperCase() || row.finalCmdecod;
  const nextAtc = draft.cmclascd.trim().toUpperCase();
  const nextDose = draft.cmdose.trim() || row.finalDose;
  const nextFreq = draft.cmdosfrq.trim().toUpperCase() || row.finalFreq;
  const nextRoute = draft.cmroute.trim().toUpperCase();
  const nextInd = draft.indication.trim() || row.finalIndication;
  const nextStart = parsedStart.isoDisplay;
  const nextEnd = row.finalOngoing === "Y" ? "" : normalizedEnd;

  const diffs: string[] = [];
  if (nextDecod !== row.finalCmdecod) diffs.push(`CMDECOD: ${row.finalCmdecod} -> ${nextDecod}`);
  if (nextAtc !== row.finalAtc) diffs.push(`CMCLASCD: ${row.finalAtc} -> ${nextAtc}`);
  if (nextDose !== row.finalDose) diffs.push(`CMDOSE: ${row.finalDose} -> ${nextDose}`);
  if (nextFreq !== row.finalFreq) diffs.push(`CMDOSFRQ: ${row.finalFreq} -> ${nextFreq}`);
  if (nextRoute !== row.finalRoute) diffs.push(`CMROUTE: ${row.finalRoute} -> ${nextRoute}`);
  if (nextInd !== row.finalIndication) diffs.push(`CMINDC: "${row.finalIndication}" -> "${nextInd}"`);
  if (draft.linkage !== row.finalLinkage) diffs.push(`LINK: ${row.finalLinkage} -> ${draft.linkage}`);
  if (nextStart !== row.finalStart) diffs.push(`CMSTDTC: ${row.finalStart} -> ${nextStart}`);
  if (row.finalOngoing !== "Y" && nextEnd !== row.finalEnd) diffs.push(`CMENDTC: ${row.finalEnd} -> ${nextEnd}`);

  return {
    ok: true,
    nextFields: {
      cmdecod: nextDecod,
      cmclascd: nextAtc,
      cmdose: nextDose,
      cmdosfrq: nextFreq,
      cmroute: nextRoute,
      indication: nextInd,
      linkage: draft.linkage,
      cmstdtc: nextStart,
      cmendtc: nextEnd,
    },
    diffs,
  };
}

export function useHitlReviewSession(params: {
  lang: Lang;
  reconciliation: ReconciliationResult;
  clinicalNote: string;
  patientCode: string;
  protocolConfig: TrialProtocolConfig;
  orders: RawOrderInput[];
  adtTransfers: AdtTransfer[];
  labsVitals: LabVitalRecord[];
}) {
  const { lang, reconciliation, clinicalNote, patientCode, protocolConfig, orders, adtTransfers, labsVitals } = params;
  const [overrides, setOverrides] = useState<Record<string, HitlOverride>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const overridesRef = useRef(overrides);
  overridesRef.current = overrides;

  const addAudit = useCallback(
    (edc_id: string, cmdecod: string, action: AuditLogEntry["action"], detail: string) => {
      setAuditLogs((prev) => [
        {
          id: `AUD-${prev.length + 1}`,
          timestamp: new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
          edc_id,
          cmdecod,
          action,
          detail,
        },
        ...prev,
      ]);
    },
    []
  );

  const resetSession = useCallback(() => {
    setOverrides({});
    setAuditLogs([]);
  }, []);

  /** Synchronously count revoked approvals via ref BEFORE React 18 batched updates (StrictMode-safe). */
  const revokeAllApprovals = useCallback(
    (reason: string) => {
      const revokedCount = Object.values(overridesRef.current).filter((v) => v.approved).length;
      if (revokedCount === 0) return;
      setOverrides((prev) => {
        const next: Record<string, HitlOverride> = {};
        for (const [k, v] of Object.entries(prev)) {
          next[k] = { ...v, approved: false };
        }
        return next;
      });
      addAudit("GLOBAL", "ALL", "UNAPPROVE", `${reason} — 自動撤銷先前 ${revokedCount} 筆確認狀態，須重新覆核`);
    },
    [addAudit]
  );

  const enrichedEdcRows: EnrichedEdcRow[] = useMemo(() => {
    return reconciliation.edc_proposals.map((row) => {
      const linkedAnom = reconciliation.anomalies.find((a) => row.anomaly_ids.includes(a.anomaly_id));
      const nlp = predictConMedContext(
        clinicalNote,
        row.cmtrt,
        row.cmdecod,
        row.prior_to_trial_day1,
        linkedAnom?.type,
        row.structured_indication_hint || row.default_indication,
        [row.cmstdtc]
      );
      const ov = overrides[row.row_key];
      const fusedLinkage: EdcLinkageType =
        row.triage_category === "PROPHYLAXIS"
          ? "PROPHYLAXIS"
          : row.triage_category === "MH"
          ? "MH"
          : row.triage_category === "AE"
          ? "AE"
          : row.triage_category === "PENDING_PI_CS_NCS"
          ? "PENDING_PI"
          : nlp.linkage;
      const fusedIndication =
        row.structured_indication_hint ||
        (nlp.indicationConfidence >= 0.45
          ? nlp.indication
          : lang === "zh"
          ? "待補病歷適應症（請核對原始病歷）"
          : "Indication Not Documented (Verify Chart)");

      return {
        ...row,
        aiIndication: fusedIndication,
        aiIndicationConf: nlp.indicationConfidence,
        indicationTopFeatures: nlp.indicationTopFeatures,
        aiLinkage: fusedLinkage,
        aiLinkageConf: nlp.linkageConfidence,
        linkageProbs: nlp.linkageProbs,
        linkageTopFeatures: nlp.linkageTopFeatures,
        linkageIntercept: nlp.linkageIntercept,
        linkageWinningLogit: nlp.linkageWinningLogit,
        evidenceSentence: nlp.evidenceSentence,
        finalCmdecod: ov?.cmdecod ?? row.cmdecod,
        finalAtc: ov?.cmclascd ?? row.cmclascd,
        finalDose: ov?.cmdose ?? row.cmdose,
        finalFreq: ov?.cmdosfrq ?? row.cmdosfrq,
        finalRoute: ov?.cmroute ?? row.cmroute,
        finalIndication: ov?.indication ?? fusedIndication,
        finalLinkage: ov?.linkage ?? fusedLinkage,
        finalStart: ov?.cmstdtc ?? row.cmstdtc,
        finalEnd: ov?.cmendtc ?? row.cmendtc,
        finalOngoing: ov?.cmongo ?? row.cmongo,
        approved: ov?.approved ?? false,
      };
    });
  }, [reconciliation, clinicalNote, overrides, lang]);

  const handleApprove = useCallback(
    (row: EnrichedEdcRow) => {
      const nextApproved = !row.approved;
      setOverrides((prev) => ({
        ...prev,
        [row.row_key]: { ...(prev[row.row_key] || {}), approved: nextApproved },
      }));
      addAudit(
        row.edc_id,
        row.cmdecod,
        nextApproved ? "APPROVE" : "UNAPPROVE",
        nextApproved
          ? `CRN Draft Confirmed: ${row.cmtrt} -> ${row.cmdecod} (${row.finalStart}~${row.finalOngoing === "Y" ? "ONGOING" : row.finalEnd}, ${row.finalIndication} [${row.finalLinkage}])`
          : lang === "zh"
          ? "取消確認，狀態退回 Pending"
          : "Approval reverted to Pending"
      );
    },
    [addAudit, lang]
  );

  const handleToggleOngoing = useCallback(
    (row: EnrichedEdcRow) => {
      const nextVal: "Y" | "N" = row.finalOngoing === "Y" ? "N" : "Y";
      const wasApproved = row.approved;
      setOverrides((prev) => ({
        ...prev,
        [row.row_key]: {
          ...(prev[row.row_key] || {}),
          approved: false,
          cmongo: nextVal,
          cmendtc: nextVal === "Y" ? "" : prev[row.row_key]?.cmendtc || row.cmendtc,
        },
      }));
      addAudit(
        row.edc_id,
        row.cmdecod,
        "TOGGLE_ONGOING",
        `CMENRTPT/ONGOING: ${row.finalOngoing} -> ${nextVal}${wasApproved ? " (修改後自動撤銷確認，須重新覆核)" : ""}`
      );
    },
    [addAudit]
  );

  const commitRowEdit = useCallback(
    (row: EnrichedEdcRow, draft: RowEditDraft): { ok: boolean; error?: string } => {
      const checked = validateAndDiffRowEdit(row, draft, lang);
      if (!checked.ok) return { ok: false, error: checked.error };
      if (checked.diffs.length > 0) {
        const wasApproved = row.approved;
        setOverrides((prev) => ({
          ...prev,
          [row.row_key]: { ...(prev[row.row_key] || {}), approved: false, ...checked.nextFields },
        }));
        addAudit(
          row.edc_id,
          checked.nextFields.cmdecod || row.finalCmdecod,
          "EDIT",
          `${checked.diffs.join("; ")}${wasApproved ? " [修改後已自動撤銷確認，須重新覆核]" : ""}`
        );
      }
      return { ok: true };
    },
    [addAudit, lang]
  );

  const exportEdcCsv = useCallback(() => {
    const header =
      "STUDYID,DOMAIN,USUBJID,CMSEQ,CMTRT,CMDECOD,CMCLASCD,CMCLAS,CMDOSE,CMDOSU,CMDOSTXT,CMDOSFRQ,CMROUTE,CMINDC,CMLINK_CAT,CMSTDTC,CMENDTC,CMENRTPT,CMENTPT";
    const validIsoDates = [
      ...orders.map((o) => o.start_date),
      ...enrichedEdcRows.flatMap((r) => [r.finalStart, r.finalEnd]),
      ...adtTransfers.flatMap((ev) => [ev.in_time.slice(0, 10), (ev.out_time || "").slice(0, 10)]),
      ...labsVitals.map((lv) => lv.date.slice(0, 10)),
    ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const clinicalCutoff =
      validIsoDates.length > 0 ? validIsoDates.sort()[validIsoDates.length - 1] : new Date().toISOString().slice(0, 10);

    const lines = enrichedEdcRows.map((r, i) => {
      const pd = parseDose(r.finalDose);
      const pf = parseFrequency(r.finalFreq);
      const ctUnit = !pd.isRangeOrCombo ? normalizeCdiscUnit(pd.origUnit) : "";
      const hasNumericCt = Boolean(!pd.isRangeOrCombo && pd.origValue !== null && ctUnit);
      const cleanAtc = r.finalAtc && r.finalAtc !== "UNMAPPED" ? r.finalAtc : "";
      return [
        csvCell(protocolConfig.protocol_id || "STUDY-DEMO"),
        csvCell("CM"),
        csvCell(patientCode),
        i + 1,
        csvCell(r.cmtrt),
        csvCell(r.finalCmdecod),
        csvCell(cleanAtc),
        csvCell(r.cmclas),
        hasNumericCt ? pd.origValue : "",
        csvCell(hasNumericCt ? ctUnit : ""),
        csvCell(hasNumericCt ? "" : r.finalDose),
        csvCell(toCdiscFreqCode(pf.base_code, pf.is_prn, pf.is_stat)),
        csvCell(toCdiscRoute(r.finalRoute)),
        csvCell(sanitizeCmindcForExport(r.finalIndication)),
        csvCell(r.finalLinkage),
        csvCell(r.finalStart),
        csvCell(r.finalOngoing === "Y" ? "" : r.finalEnd),
        csvCell(r.finalOngoing === "Y" ? "ONGOING" : ""),
        csvCell(r.finalOngoing === "Y" ? clinicalCutoff : ""),
      ].join(",");
    });
    downloadTextFile(`${patientCode}_CDISC_SDTM_CM.csv`, [header, ...lines].join("\n"), "text/csv;charset=utf-8");
  }, [adtTransfers, enrichedEdcRows, labsVitals, orders, patientCode, protocolConfig.protocol_id]);

  const exportDrugMapCsv = useCallback(() => {
    const header = "ORDER_ID,EDC_TRIAGE,ORIGINAL_HOSPITAL_NAME_CMTRT,STANDARDIZED_GENERIC_CMDECOD,WHO_ATC_CODE,CARE_SETTING";
    const lines = reconciliation.all_triaged_orders.map((o) =>
      [
        csvCell(o.order_id),
        csvCell(o.triage_category),
        csvCell(o.cmtrt),
        csvCell(o.cmdecod),
        csvCell(o.atc_code === "UNMAPPED" ? "" : o.atc_code),
        csvCell(o.care_setting),
      ].join(",")
    );
    downloadTextFile(`${patientCode}_Drug_Standardization_Map.csv`, [header, ...lines].join("\n"), "text/csv;charset=utf-8");
  }, [patientCode, reconciliation.all_triaged_orders]);

  const exportFhirJson = useCallback(() => {
    const fhirBundle = {
      resourceType: "Bundle",
      type: "collection",
      timestamp: new Date().toISOString(),
      entry: enrichedEdcRows.map((r) => {
        const cleanInd = sanitizeCmindcForExport(r.finalIndication);
        const pf = parseFrequency(r.finalFreq);
        const coding =
          r.finalAtc && r.finalAtc !== "UNMAPPED"
            ? [{ system: "http://www.whocc.no/atc", code: r.finalAtc, display: r.finalCmdecod }]
            : [];
        return {
          resource: {
            resourceType: "MedicationStatement",
            id: r.edc_id,
            status: r.finalOngoing === "Y" ? "active" : "completed",
            subject: { display: patientCode },
            medicationCodeableConcept: {
              text: r.cmtrt,
              ...(coding.length > 0 ? { coding } : {}),
            },
            effectivePeriod: {
              start: r.finalStart,
              ...(r.finalOngoing === "N" && r.finalEnd ? { end: r.finalEnd } : {}),
            },
            ...(cleanInd ? { reasonCode: [{ text: `${cleanInd} [${r.finalLinkage}]` }] } : {}),
            dosage: [
              {
                text: `${r.finalDose} ${toCdiscFreqCode(pf.base_code, pf.is_prn, pf.is_stat) || r.finalFreq}${r.finalRoute ? ` (${r.finalRoute})` : ""}`,
              },
            ],
          },
        };
      }),
    };
    downloadTextFile(
      `${patientCode}_FHIR_R4_MedicationStatement.json`,
      JSON.stringify(fhirBundle, null, 2),
      "application/json;charset=utf-8"
    );
  }, [enrichedEdcRows, patientCode]);

  const exportAuditJson = useCallback(() => {
    downloadTextFile(
      `${patientCode}_Session_Review_Log_Prototype.json`,
      JSON.stringify(
        {
          patient_code: patientCode,
          generated_at: new Date().toISOString(),
          model: LOCAL_MODEL_METADATA.name,
          disclaimer:
            "Client-Side Tamper-Evident Prototype review log (NOT a validated 21 CFR Part 11 server-side system).",
          session_logs: auditLogs,
        },
        null,
        2
      ),
      "application/json;charset=utf-8"
    );
  }, [auditLogs, patientCode]);

  return {
    overrides,
    auditLogs,
    enrichedEdcRows,
    resetSession,
    revokeAllApprovals,
    handleApprove,
    handleToggleOngoing,
    commitRowEdit,
    exportEdcCsv,
    exportDrugMapCsv,
    exportFhirJson,
    exportAuditJson,
  };
}
