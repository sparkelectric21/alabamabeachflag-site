import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alertBaldwinView } from "../admin/verification/core.js";

const sample = Object.freeze({
  schemaVersion: 1, source: "AlertBaldwin", mode: "shadow", status: "agreement", coverage: "regional",
  primaryFlag: "yellow", purpleFlag: false, issuedAt: "2030-01-15T15:00:00.000Z",
  receivedAt: "2030-01-15T15:01:00.000Z", comparedAt: "2030-01-15T15:02:00.000Z",
  cities: [{ city: "Gulf Shores", status: "agreement" }, { city: "Orange Beach", status: "agreement" }],
  automaticFailoverEnabled: false
});

test("an absent optional provider result is missing, with no current color, purple, or city inference", () => {
  for (const value of [undefined, null]) {
    const view = alertBaldwinView(value);
    assert.equal(view.status, "missing");
    assert.equal(view.primaryFlag, "Unknown");
    assert.equal(view.purpleFlag, "Unknown");
    assert.match(view.coverage, /Regional only/);
    assert.equal(view.mode, "Shadow comparison only");
    assert.equal(view.failover, "Disabled by design");
    assert.deepEqual(view.cities, [{city: "Gulf Shores", label: "Comparison unavailable"}, {city: "Orange Beach", label: "Comparison unavailable"}]);
  }
});

test("fresh agreement describes regional evidence, explicit purple absence, and both city comparisons without publication", () => {
  const view = alertBaldwinView(sample);
  assert.equal(view.status, "agreement");
  assert.equal(view.primaryFlag, "Yellow");
  assert.equal(view.purpleFlag, "Reported absent");
  assert.equal(view.comparedAt, sample.comparedAt);
  assert.equal(view.issuedAt, sample.issuedAt);
  assert.equal(view.receivedAt, sample.receivedAt);
  assert.match(view.description, /not authorization to publish/);
  assert.ok(view.cities.every(city => city.label === "Agrees with regional evidence"));
  assert.equal(view.failover, "Disabled by design");
});

test("stale regional evidence is displayed only as historical; no city agreement is carried forward", () => {
  const view = alertBaldwinView({ ...sample, status: "stale" });
  assert.equal(view.status, "stale");
  assert.match(view.description, /historical.*does not establish current/);
  assert.equal(view.primaryFlag, "Yellow");
  assert.ok(view.cities.every(city => city.label === "Comparison unavailable"));
});

test("known conflict and partial unconfirmed city comparisons remain distinct", () => {
  const conflict = alertBaldwinView({ ...sample, status: "conflict", cities: [{ city: "Gulf Shores", status: "agreement" }, { city: "Orange Beach", status: "conflict" }] });
  assert.equal(conflict.badgeStatus, "fail");
  assert.equal(conflict.cities[1].label, "Differs from regional evidence");
  const unconfirmed = alertBaldwinView({ ...sample, status: "unconfirmed", purpleFlag: null, cities: [{ city: "Gulf Shores", status: "unconfirmed" }, { city: "Orange Beach", status: "unavailable" }] });
  assert.equal(unconfirmed.badgeStatus, "warning");
  assert.equal(unconfirmed.purpleFlag, "Unknown");
  assert.equal(unconfirmed.cities[0].label, "Comparison unconfirmed");
  assert.equal(unconfirmed.cities[1].label, "Comparison unavailable");
});

test("competing alerts may have conflict status but no reportable regional flag", () => {
  const view = alertBaldwinView({ ...sample, status: "conflict", primaryFlag: null, purpleFlag: null, issuedAt: null, receivedAt: null, cities: sample.cities.map(city => ({ ...city, status: "unconfirmed" })) });
  assert.equal(view.status, "conflict");
  assert.equal(view.primaryFlag, "Unknown");
  assert.equal(view.purpleFlag, "Unknown");
});

test("incompatible or malformed responses fail closed and cannot enable failover", () => {
  const variants = [
    { schemaVersion: 2 }, { source: "Untrusted" }, { mode: "live" }, { automaticFailoverEnabled: true },
    { coverage: "Orange Beach" }, { status: "safe" }, { status: "constructor" },
    { primaryFlag: "purple" }, { purpleFlag: "false" }, { comparedAt: "2030-02-30T15:00:00Z" },
    { issuedAt: "yesterday" }, { receivedAt: "2030-01-15" }, { cities: [sample.cities[0], sample.cities[0]] },
    { cities: [{city: "Gulf Shores", status: "verified"}, sample.cities[1]] },
    { purpleFlag: null }, { primaryFlag: null }, { issuedAt: null }, { cities: sample.cities.map(city => ({ ...city, status: "unconfirmed" })) }
  ];
  for (const variant of variants) {
    const view = alertBaldwinView({ ...sample, ...variant });
    assert.equal(view.status, "invalid", JSON.stringify(variant));
    assert.equal(view.primaryFlag, "Unknown");
    assert.equal(view.purpleFlag, "Unknown");
    assert.equal(view.comparedAt, null);
    assert.equal(view.failover, "Disabled by design");
    assert.ok(view.cities.every(city => city.label === "Comparison unavailable"));
  }
});

test("a purported fresh comparison fails closed for impossible ordering, ages over one hour, or a Central midnight crossing", () => {
  for (const times of [
    { issuedAt: "2030-01-15T15:01:30.000Z" },
    { receivedAt: "2030-01-15T15:03:00.000Z" },
    { issuedAt: "2030-01-15T14:01:59.999Z" },
    { issuedAt: "2030-01-15T05:59:59.000Z", receivedAt: "2030-01-15T06:00:00.000Z", comparedAt: "2030-01-15T06:01:00.000Z" }
  ]) {
    for (const status of ["agreement", "unconfirmed", "conflict"]) {
      const view = alertBaldwinView({ ...sample, ...times, status });
      assert.equal(view.status, "invalid");
      assert.equal(view.primaryFlag, "Unknown");
      assert.ok(view.cities.every(city => city.label === "Comparison unavailable"));
    }
  }
  assert.equal(alertBaldwinView({ ...sample, issuedAt: "2030-01-15T14:02:00.000Z" }).status, "agreement");
  assert.equal(alertBaldwinView({ ...sample, status: "stale", issuedAt: "2030-01-15T14:01:59.999Z" }).status, "stale");
});

test("competing alert conflict with redacted values remains visible even if the latest recorded issuance is old", () => {
  const view = alertBaldwinView({ ...sample, status: "conflict", primaryFlag: null, purpleFlag: null,
    issuedAt: "2030-01-15T12:00:00.000Z", receivedAt: "2030-01-15T12:01:00.000Z",
    cities: sample.cities.map(city => ({ ...city, status: "unconfirmed" })) });
  assert.equal(view.status, "conflict");
  assert.equal(view.primaryFlag, "Unknown");
  assert.ok(view.cities.every(city => city.label === "Comparison unconfirmed"));
});

test("missing and invalid results suppress any reported values; refresh failure clears previous agreement", () => {
  for (const status of ["missing", "invalid"]) {
    const view = alertBaldwinView({ ...sample, status });
    assert.equal(view.status, status);
    assert.equal(view.primaryFlag, "Unknown");
    assert.equal(view.purpleFlag, "Unknown");
    assert.equal(view.issuedAt, null);
    assert.equal(view.comparedAt, sample.comparedAt);
    assert.ok(view.cities.every(city => city.label === "Comparison unavailable"));
  }
  const failed = alertBaldwinView(sample, { refreshFailed: true });
  assert.equal(failed.status, "missing");
  assert.equal(failed.comparedAt, null);
  assert.match(failed.description, /refresh failed/);
});

test("verification page provides an accessible private display and resets it on failed refresh", () => {
  const html = readFileSync(new URL("../admin/verification/index.html", import.meta.url), "utf8");
  const script = readFileSync(new URL("../admin/verification/verification.js", import.meta.url), "utf8");
  const section = html.match(/<section[^>]*aria-labelledby="alertbaldwin-title"[^>]*>.*?<\/section>/s)[0];
  assert.match(section, /id="alertbaldwin-description" role="status" aria-live="polite"/);
  assert.match(section, /Official city and individual beach reports remain authoritative/);
  assert.doesNotMatch(section, /<button|<form|<input/);
  assert.match(script, /renderAlertBaldwin\(data.alertBaldwin\)/);
  assert.match(script, /renderAlertBaldwin\(undefined, \{ refreshFailed: true \}\)/);
});
