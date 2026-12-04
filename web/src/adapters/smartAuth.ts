/**
 * SMART on FHIR R4 Public Client OAuth 2.0 + PKCE (S256) Auth Adapter.
 * Supports BOTH EHR Launch (?iss=...&launch=...) AND Standalone Launch (?iss=... or direct UI trigger).
 */

const SMART_STORAGE_KEY = "conmed_smart_fhir_pending_v1";

export const ALLOWED_SMART_HOST_SUFFIXES = [
  "smarthealthit.org",
  "hapi.fhir.org",
  "fhir.epic.com",
  "cerner.com",
  "mohw.gov.tw",
  "ntuh.gov.tw",
  "vghtpe.gov.tw",
  "cgmh.org.tw",
] as const;

export const DEFAULT_SMART_SANDBOX_ISS = "https://launch.smarthealthit.org/v/r4/fhir";

export interface PendingSmartSession {
  iss: string;
  token_endpoint: string;
  code_verifier: string;
  state: string;
  redirect_uri: string;
  client_id: string;
  launch_mode: "ehr" | "standalone";
}

export type SmartUrlMode = "ehr-launch" | "standalone-launch" | "callback" | "none";

/** Strict SMART FHIR issuer, OAuth endpoint, and pagination next-link allowlist. */
export function validateTrustedSmartUrl(rawUrl: string, label: string): URL {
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
  const allowed =
    isLocal || ALLOWED_SMART_HOST_SUFFIXES.some((sfx) => host === sfx || host.endsWith(`.${sfx}`));
  if (!allowed) {
    throw new Error(
      `Untrusted FHIR ${label} host (${host}). Configure ALLOWED_SMART_HOST_SUFFIXES before connecting custom EHR endpoints.`
    );
  }
  return u;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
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

/** Detect SMART EHR Launch (?iss&launch), Standalone Launch (?iss), or OAuth Callback (?code&state). */
export function detectSmartUrlMode(search = typeof window !== "undefined" ? window.location.search : ""): SmartUrlMode {
  const params = new URLSearchParams(search);
  if (params.get("code") && params.get("state")) return "callback";
  if (params.get("iss") && params.get("launch")) return "ehr-launch";
  if (params.get("iss")) return "standalone-launch";
  return "none";
}

export function buildSmartScopes(mode: "ehr" | "standalone"): string {
  return [
    mode === "ehr" ? "launch" : "launch/patient",
    "openid",
    "fhirUser",
    "patient/Patient.read",
    "patient/MedicationRequest.read",
    "patient/MedicationStatement.read",
    "patient/MedicationDispense.read",
    "patient/MedicationAdministration.read",
    "patient/Encounter.read",
    "patient/Condition.read",
    "patient/Observation.read",
    "patient/Procedure.read",
    "patient/AllergyIntolerance.read",
    "patient/DocumentReference.read",
  ].join(" ");
}

async function discoverSmartEndpoints(iss: string): Promise<{ authEndpoint: string; tokenEndpoint: string }> {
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
    // Fallback to CapabilityStatement /metadata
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
  validateTrustedSmartUrl(authEndpoint, "authorization_endpoint");
  validateTrustedSmartUrl(tokenEndpoint, "token_endpoint");
  return { authEndpoint, tokenEndpoint };
}

/** Step 1: Discover SMART endpoints and redirect for OAuth 2.0 + PKCE (EHR or Standalone Launch). */
export async function initiateSmartLaunch(options?: {
  iss?: string;
  launch?: string;
  mode?: "ehr" | "standalone";
}): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const iss = (options?.iss || params.get("iss") || "").replace(/\/+$/, "");
  const launch = options?.launch ?? (params.get("launch") || "");
  const mode: "ehr" | "standalone" = options?.mode || (launch ? "ehr" : "standalone");

  if (!iss) throw new Error("Missing FHIR server iss parameter.");
  if (mode === "ehr" && !launch) throw new Error("EHR Launch requires a launch token.");
  validateTrustedSmartUrl(iss, "iss");

  const { authEndpoint, tokenEndpoint } = await discoverSmartEndpoints(iss);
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
    launch_mode: mode,
  };
  sessionStorage.setItem(SMART_STORAGE_KEY, JSON.stringify(pending));

  const authUrl = new URL(authEndpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", buildSmartScopes(mode));
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("aud", iss);
  if (mode === "ehr" && launch) authUrl.searchParams.set("launch", launch);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  window.location.assign(authUrl.toString());
}

export async function initiateSmartEhrLaunch(): Promise<void> {
  return initiateSmartLaunch({ mode: "ehr" });
}

export async function initiateSmartStandaloneLaunch(iss = DEFAULT_SMART_SANDBOX_ISS): Promise<void> {
  return initiateSmartLaunch({ iss, mode: "standalone", launch: "" });
}

export async function exchangeSmartAuthCode(): Promise<{
  pending: PendingSmartSession;
  accessToken: string;
  patientId: string;
}> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code") || "";
  const state = params.get("state") || "";

  const rawPending = sessionStorage.getItem(SMART_STORAGE_KEY);
  if (!rawPending) {
    throw new Error("SMART session expired or not found in sessionStorage. Please re-launch.");
  }
  const pending = JSON.parse(rawPending) as PendingSmartSession;
  if (pending.state !== state) {
    throw new Error("OAuth2 state mismatch. Please re-launch from SMART Launcher.");
  }
  validateTrustedSmartUrl(pending.token_endpoint, "token_endpoint");

  const body = new URLSearchParams();
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", pending.redirect_uri);
  body.set("client_id", pending.client_id);
  body.set("code_verifier", pending.code_verifier);

  const tokenResp = await fetch(pending.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  if (!tokenResp.ok) {
    const errTxt = await tokenResp.text();
    throw new Error(`SMART token exchange failed (${tokenResp.status}): ${errTxt.slice(0, 180)}`);
  }

  const tokenData = await tokenResp.json();
  const accessToken = tokenData.access_token as string;
  const patientId = tokenData.patient as string;

  window.history.replaceState({}, document.title, pending.redirect_uri);
  sessionStorage.removeItem(SMART_STORAGE_KEY);

  if (!accessToken || !patientId) {
    throw new Error("SMART token response did not include access_token and patient context.");
  }
  return { pending, accessToken, patientId };
}
