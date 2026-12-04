/**
 * Atomic Hook 3: SMART on FHIR R4 OAuth 2.0 + PKCE Launch / Callback lifecycle hook.
 * Supports BOTH EHR Launch (?iss=...&launch=...) AND Standalone Launch (?iss=...).
 */

import { useEffect, useRef, useState } from "react";
import {
  SmartFhirLoadedPatient,
  completeSmartOAuthAndFetch,
  detectSmartUrlMode,
  initiateSmartEhrLaunch,
  initiateSmartStandaloneLaunch,
} from "../engine/smartFhirClient";
import { Lang } from "../i18n/translations";

export function useSmartFhirLaunch(
  lang: Lang,
  onPatientLoaded: (patient: SmartFhirLoadedPatient) => void
) {
  const [smartStatus, setSmartStatus] = useState<string | null>(null);
  const [smartError, setSmartError] = useState<string | null>(null);
  const callbackRef = useRef(onPatientLoaded);
  callbackRef.current = onPatientLoaded;

  useEffect(() => {
    const mode = detectSmartUrlMode();
    if (mode === "ehr-launch") {
      setSmartStatus(
        lang === "zh"
          ? "偵測到 SMART on FHIR EHR Launch，正在向授權伺服器進行 OAuth 2.0 PKCE 驗證..."
          : "SMART on FHIR EHR Launch detected — redirecting for OAuth 2.0 PKCE authorization..."
      );
      initiateSmartEhrLaunch().catch((err) => {
        setSmartStatus(null);
        setSmartError(String(err?.message || err));
      });
    } else if (mode === "standalone-launch") {
      setSmartStatus(
        lang === "zh"
          ? "偵測到 SMART on FHIR Standalone Launch，正在向 FHIR 授權伺服器發起 launch/patient 驗證..."
          : "SMART on FHIR Standalone Launch detected — redirecting with launch/patient scope..."
      );
      const iss = new URLSearchParams(window.location.search).get("iss") || undefined;
      initiateSmartStandaloneLaunch(iss).catch((err) => {
        setSmartStatus(null);
        setSmartError(String(err?.message || err));
      });
    } else if (mode === "callback") {
      setSmartStatus(
        lang === "zh"
          ? "OAuth 2.0 授權成功，正在分頁拉取 FHIR R4 病患資源（含 MedicationStatement 與 DocumentReference）..."
          : "OAuth 2.0 authorized — fetching paginated FHIR R4 resources (including MedicationStatement & DocumentReference)..."
      );
      completeSmartOAuthAndFetch()
        .then((res) => {
          callbackRef.current(res);
          setSmartStatus(null);
          document.getElementById("workbench")?.scrollIntoView({ behavior: "smooth" });
        })
        .catch((err) => {
          setSmartStatus(null);
          setSmartError(String(err?.message || err));
        });
    }
    // Intentionally run once on initial page load to handle SMART OAuth redirect parameters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { smartStatus, smartError };
}
