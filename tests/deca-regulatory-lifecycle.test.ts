import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DECA_PUBLIC_POST_COMPLETION_MS,
  decaMinimumPublicUntilMs,
  decaPublicAccessWindowIsUsable,
} from "../lib/regulatory-lifecycle.ts";

const completedAt = "2026-09-01T12:00:00.000Z";
const minimumPublicUntil = "2026-09-08T12:00:00.000Z";

test("DeCA public window requires at least seven days after service completion", () => {
  assert.equal(
    decaMinimumPublicUntilMs(completedAt),
    Date.parse(completedAt) + DECA_PUBLIC_POST_COMPLETION_MS,
  );
});

test("DeCA token remains usable during service and throughout the seven-day minimum", () => {
  const row = {
    valid_from: "2026-09-01T08:00:00.000Z",
    service_completed_at: completedAt,
    public_until: minimumPublicUntil,
    deactivated_at: null,
  };

  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-01T10:00:00.000Z")), true);
  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-04T12:00:00.000Z")), true);
  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse(minimumPublicUntil)), true);
  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-08T12:00:00.001Z")), false);
});

test("DeCA permits windows longer than seven days and expires only after public_until", () => {
  const row = {
    valid_from: "2026-09-01T08:00:00.000Z",
    service_completed_at: completedAt,
    public_until: "2026-09-15T12:00:00.000Z",
    deactivated_at: null,
  };

  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-10T12:00:00.000Z")), true);
  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-15T12:00:00.000Z")), true);
  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-15T12:00:00.001Z")), false);
});

test("DeCA fails closed when public_until is configured below the seven-day minimum", () => {
  const row = {
    valid_from: "2026-09-01T08:00:00.000Z",
    service_completed_at: completedAt,
    public_until: "2026-09-08T11:59:59.999Z",
    deactivated_at: null,
  };

  assert.equal(decaPublicAccessWindowIsUsable(row, Date.parse("2026-09-02T12:00:00.000Z")), false);
});

test("DeCA: las fechas de solicitud deben ser ISO, reales y tener zona horaria", async () => {
  const { parseRegulatoryInstant } = await import("../lib/regulatory-lifecycle.ts");
  for (const invalid of [
    null, undefined, 0, "2027-01-03T08:00:00Z\n", " 2027-01-03T08:00:00Z", "2027-01-03", "01/02/2027", "2027-01-03T08:00:00",
    "2027-02-31T12:00:00Z", "2027-02-29T12:00:00Z", "2027-04-31T12:00:00Z",
    "2027-01-03T24:00:00Z", "2027-01-03T08:60:00Z", "2027-01-03T08:00:60Z",
    "2027-01-03T08:00:00+01:60", "2027-01-03T08:00:00+24:00",
  ]) assert.equal(parseRegulatoryInstant(invalid), null, String(invalid));
  assert.equal(parseRegulatoryInstant("2028-02-29T12:00:00Z"), "2028-02-29T12:00:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-01-03T08:00:00+01:00"), "2027-01-03T07:00:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-01-03T08:00Z"), "2027-01-03T08:00:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-01-03T00:00:00.123-04:00"), "2027-01-03T04:00:00.123Z");
});


test("DeCA: las zonas horarias no cambian el instante ni desbordan el año ISO", async () => {
  const { parseRegulatoryInstant } = await import("../lib/regulatory-lifecycle.ts");
  for (const invalid of ["0000-01-01T00:00Z", "0001-01-01T00:00+01:00", "9999-12-31T23:59:59-01:00"]) {
    assert.equal(parseRegulatoryInstant(invalid), null, invalid);
  }
  assert.equal(parseRegulatoryInstant("0001-01-01T00:00Z"), "0001-01-01T00:00:00.000Z");
  assert.equal(parseRegulatoryInstant("9999-12-31T23:59:59Z"), "9999-12-31T23:59:59.000Z");
  assert.equal(parseRegulatoryInstant("2027-03-28T01:30+01:00"), "2027-03-28T00:30:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-03-28T03:30+02:00"), "2027-03-28T01:30:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-10-31T02:30+02:00"), "2027-10-31T00:30:00.000Z");
  assert.equal(parseRegulatoryInstant("2027-10-31T02:30+01:00"), "2027-10-31T01:30:00.000Z");
});
