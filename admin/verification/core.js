import { centralParts } from "../shared.js";
export const VERIFICATION_ENDPOINT = "/admin/service/admin/verification";
export const LOCATION_NAMES = { "gulf-shores-public-beach": "Gulf Shores Public Beach", "gulf-state-park-pavilion": "Gulf State Park Pavilion", "little-lagoon-pass": "Little Lagoon Pass", "cotton-bayou": "Cotton Bayou", "alabama-point": "Alabama Point", "florida-point": "Florida Point" };
export { formatCentralTime as formatDate } from "../shared.js";
export function formatDuration(value) { return Number.isFinite(value) ? value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} sec` : "Not available"; }
export function statusLabel(value) { return ({ pass: "Passing", warning: "Warning", fail: "Failed", unavailable: "Unavailable" })[value] || "Unavailable"; }
export function historyMatches(item, { status = "", verifierId = "", search = "" } = {}) { if (status && item.status !== status) return false; if (verifierId && item.verifierId !== verifierId) return false; const query = search.trim().toLowerCase(); if (!query) return true; return [item.verifierId, item.verifierName, item.slot, item.reason, ...(item.locations || []).flatMap((location) => [location.name, location.message]), ...(item.checks || []).flatMap((check) => [check.name, check.provider, check.location, check.expectedValue, check.actualValue, check.message])].filter(Boolean).join(" ").toLowerCase().includes(query); }
export function fleetHistory(data) { return (data.verifiers || []).flatMap((verifier) => (verifier.history || []).map((report) => ({ ...report, verifierId: verifier.id, verifierName: verifier.displayName }))).sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt))); }
export function failureMessage({ status = 0, redirected = false, contentType = "", network = false } = {}) { if (network || redirected || status === 401 || status === 403 || !contentType.includes("application/json")) return "Your admin Access session may have expired. Re-authenticate and refresh this page."; return "Verification data could not be refreshed. The last successful state remains visible."; }
export function pollController({ refresh, documentRef = document, intervalMs = 60000, timers = globalThis }) { let timer = null; const stop = () => { if (timer !== null) timers.clearInterval(timer); timer = null; }; const start = () => { stop(); if (!documentRef.hidden) timer = timers.setInterval(refresh, intervalMs); }; const visibility = () => documentRef.hidden ? stop() : (refresh(), start()); documentRef.addEventListener("visibilitychange", visibility); start(); return { stop() { stop(); documentRef.removeEventListener("visibilitychange", visibility); }, isRunning: () => timer !== null }; }

const ALERT_BALDWIN_STATUS = {
  missing: ["Missing evidence", "unavailable", "No secondary observation is available for comparison."],
  stale: ["Stale evidence", "warning", "The secondary observation is historical; it does not establish current beach conditions."],
  invalid: ["Invalid evidence", "warning", "The secondary evidence or its comparison could not be trusted."],
  conflict: ["Conflict", "fail", "Conflicting observations require review; this comparison cannot change published flags."],
  agreement: ["Agreement", "pass", "Regional evidence agrees with both independent city comparisons; this is comparison only, not authorization to publish."],
  unconfirmed: ["Unconfirmed", "warning", "Some evidence is uncertain or unavailable; full agreement has not been established."]
};
const ALERT_BALDWIN_FLAG = { green: "Green", yellow: "Yellow", red: "Red", doubleRed: "Double red" };
const ALERT_BALDWIN_CITY_STATUS = {
  agreement: "Agrees with regional evidence",
  conflict: "Differs from regional evidence",
  unavailable: "Comparison unavailable",
  unconfirmed: "Comparison unconfirmed"
};
const ALERT_BALDWIN_CITIES = ["Gulf Shores", "Orange Beach"];
const hasOwn = (object, key) => typeof key === "string" && Object.hasOwn(object, key);
function isUtcTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value);
}
// Mirror the API's provisional shadow comparison age and Central-day boundary.
// This is a comparison validity rule, not an estimate of when an alert expires.
const ALERT_BALDWIN_SHADOW_MAX_AGE_MS = 60 * 60 * 1000;
function centralDay(value) {
  const { year, month, day } = centralParts(new Date(value));
  return `${year}-${month}-${day}`;
}
function validComparisonTimes(value) {
  const { issuedAt, receivedAt, comparedAt } = value;
  const requiresFreshEvidence = value.status === "agreement" || value.status === "unconfirmed" ||
    (value.status === "conflict" && (value.primaryFlag !== null || value.purpleFlag !== null ||
      value.cities.some(city => ["agreement", "conflict"].includes(city.status))));
  if (issuedAt === null || receivedAt === null) return issuedAt === null && receivedAt === null && !requiresFreshEvidence;
  const issued = Date.parse(issuedAt), received = Date.parse(receivedAt), compared = Date.parse(comparedAt);
  if (issued > received || received > compared) return false;
  if (!requiresFreshEvidence) return true;
  return compared - issued <= ALERT_BALDWIN_SHADOW_MAX_AGE_MS &&
    centralDay(issuedAt) === centralDay(comparedAt) && centralDay(receivedAt) === centralDay(comparedAt);
}
function validShadowComparison(value) {
  return value && typeof value === "object" && value.schemaVersion === 1 &&
    value.mode === "shadow" && value.source === "AlertBaldwin" && value.coverage === "regional" &&
    value.automaticFailoverEnabled === false && hasOwn(ALERT_BALDWIN_STATUS, value.status) &&
    (value.primaryFlag === null || hasOwn(ALERT_BALDWIN_FLAG, value.primaryFlag)) &&
    (value.purpleFlag === null || typeof value.purpleFlag === "boolean") &&
    (value.issuedAt === null || isUtcTimestamp(value.issuedAt)) &&
    (value.receivedAt === null || isUtcTimestamp(value.receivedAt)) && isUtcTimestamp(value.comparedAt) &&
    Array.isArray(value.cities) && value.cities.length === ALERT_BALDWIN_CITIES.length &&
    ALERT_BALDWIN_CITIES.every(city => value.cities.filter(item => item && item.city === city && hasOwn(ALERT_BALDWIN_CITY_STATUS, item.status)).length === 1) &&
    (value.status !== "agreement" || (value.primaryFlag !== null && value.purpleFlag !== null &&
      value.issuedAt !== null && value.receivedAt !== null && value.cities.every(item => item.status === "agreement"))) && validComparisonTimes(value);
}

// Normalize untrusted, optional admin-only evidence. Never infer a local flag from the regional alert.
export function alertBaldwinView(value, { refreshFailed = false } = {}) {
  const valid = !refreshFailed && validShadowComparison(value);
  const status = refreshFailed || value == null ? "missing" : valid ? value.status : "invalid";
  const [label, badgeStatus, description] = ALERT_BALDWIN_STATUS[status];
  const hasReportedEvidence = valid && !["missing", "invalid"].includes(status);
  const hasCityComparison = hasReportedEvidence && status !== "stale";
  return {
    status, label, badgeStatus,
    description: refreshFailed ? "Verification refresh failed; no current secondary comparison is available." : description,
    mode: "Shadow comparison only",
    coverage: "Regional only; not city- or beach-specific evidence",
    failover: "Disabled by design",
    primaryFlag: hasReportedEvidence && value.primaryFlag !== null ? ALERT_BALDWIN_FLAG[value.primaryFlag] : "Unknown",
    purpleFlag: !hasReportedEvidence || value.purpleFlag === null ? "Unknown" : value.purpleFlag ? "Reported present" : "Reported absent",
    issuedAt: hasReportedEvidence ? value.issuedAt : null,
    receivedAt: hasReportedEvidence ? value.receivedAt : null,
    comparedAt: valid ? value.comparedAt : null,
    cities: ALERT_BALDWIN_CITIES.map(city => ({
      city,
      label: ALERT_BALDWIN_CITY_STATUS[hasCityComparison ? value.cities.find(item => item.city === city).status : "unavailable"]
    }))
  };
}
