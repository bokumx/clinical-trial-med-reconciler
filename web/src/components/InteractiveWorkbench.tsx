/**
 * Pure Container Component for the 4-Stage ConMed Reconciliation Workbench.
 *
 * All domain state, HITL overrides, and SMART on FHIR OAuth lifecycle are isolated into
 * 3 atomic hooks (`usePatientWorkspaceReducer`, `useHitlReviewSession`, `useSmartFhirLaunch`).
 * Ephemeral view state (EHR tab, triage filter, timeline filter, XAI toggles, row-local editDraft)
 * lives inside the Stage 1–4 subcomponents so row typing never re-renders the outer workbench.
 */

import React, { useCallback, useRef } from "react";
import { useHitlReviewSession, usePatientWorkspaceReducer, useSmartFhirLaunch } from "../hooks";
import { Lang } from "../i18n/translations";
import {
  Stage1EhrSourcesPanel,
  Stage2TriagePanel,
  Stage3TimelinePanel,
  Stage4EdcReviewTable,
  WorkspaceHeaderAndProtocol,
} from "./workbench";

interface Props {
  lang: Lang;
}

export const InteractiveWorkbench: React.FC<Props> = ({ lang }) => {
  const resetReviewRef = useRef<() => void>(() => {});
  const revokeApprovalsRef = useRef<(reason: string) => void>(() => {});

  const handleResetReview = useCallback(() => resetReviewRef.current(), []);
  const handleRevokeApprovals = useCallback((reason: string) => revokeApprovalsRef.current(reason), []);

  const workspace = usePatientWorkspaceReducer(lang, handleResetReview, handleRevokeApprovals);

  const hitl = useHitlReviewSession({
    lang,
    reconciliation: workspace.reconciliation,
    clinicalNote: workspace.state.clinicalNote,
    patientCode: workspace.state.patientCode,
    trialDay1: workspace.state.trialDay1,
    protocolConfig: workspace.state.protocolConfig,
    orders: workspace.state.orders,
    adtTransfers: workspace.state.adtTransfers,
    labsVitals: workspace.state.labsVitals,
  });

  resetReviewRef.current = hitl.resetSession;
  revokeApprovalsRef.current = hitl.revokeAllApprovals;

  const { smartStatus, smartError } = useSmartFhirLaunch(lang, workspace.loadSmartFhirPatient);

  const subjectKey = `${workspace.state.activeCaseId}:${workspace.state.patientCode}`;

  return (
    <section id="workbench" className="bg-white py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 space-y-10">
        <WorkspaceHeaderAndProtocol
          lang={lang}
          state={workspace.state}
          smartStatus={smartStatus}
          smartError={smartError}
          onLoadCase={workspace.loadLongitudinalCase}
          onCsvFile={workspace.handleCsvFile}
          onSelectCsvSubject={workspace.selectCsvSubject}
          onProtocolFile={workspace.handleProtocolFile}
          onTrialDay1Change={workspace.setTrialDay1}
          onCarryoverModeChange={workspace.setCarryoverMode}
          onTogglePremed={workspace.togglePremedIngredient}
          onAddCustomPremed={workspace.addCustomPremed}
          onPatchProtocol={workspace.patchProtocol}
        />

        <Stage1EhrSourcesPanel
          lang={lang}
          orders={workspace.state.orders}
          dispenseRecords={workspace.state.dispenseRecords}
          adtTransfers={workspace.state.adtTransfers}
          emarRecords={workspace.state.emarRecords}
          syncedDiagnoses={workspace.syncedDiagnoses}
          labsVitals={workspace.state.labsVitals}
          procedures={workspace.state.procedures}
          allergies={workspace.state.allergies}
          clinicalNote={workspace.state.clinicalNote}
          allowSoapSandboxEdit={workspace.state.allowSoapSandboxEdit}
          onToggleSoapSandbox={workspace.toggleSoapSandbox}
          onClinicalNoteChange={workspace.setClinicalNote}
        />

        <Stage2TriagePanel
          key={`stage2-${subjectKey}`}
          lang={lang}
          reconciliation={workspace.reconciliation}
        />

        <Stage3TimelinePanel
          key={`stage3-${subjectKey}`}
          lang={lang}
          reconciliation={workspace.reconciliation}
          trialDay1={workspace.state.trialDay1}
          clinicalNote={workspace.state.clinicalNote}
        />

        <Stage4EdcReviewTable
          key={`stage4-${subjectKey}`}
          lang={lang}
          saeEvents={workspace.reconciliation.sae_hospitalization_events}
          enrichedEdcRows={hitl.enrichedEdcRows}
          auditLogs={hitl.auditLogs}
          sdtmPackage={hitl.sdtmPackage}
          sdtmValidation={hitl.sdtmValidation}
          onApprove={hitl.handleApprove}
          onToggleOngoing={hitl.handleToggleOngoing}
          onCommitEdit={hitl.commitRowEdit}
          onExportEdcCsv={hitl.exportEdcCsv}
          onExportSuppcmCsv={hitl.exportSuppcmCsv}
          onExportRelrecCsv={hitl.exportRelrecCsv}
          onExportDatasetJson={hitl.exportDatasetJson}
          onExportDrugMapCsv={hitl.exportDrugMapCsv}
          onExportFhirJson={hitl.exportFhirJson}
          onExportAuditJson={hitl.exportAuditJson}
        />
      </div>
    </section>
  );
};
