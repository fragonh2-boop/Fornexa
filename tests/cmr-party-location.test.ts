import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { readCmrPartyAddress } from "../lib/cmr-party-address.ts";

const route = readFileSync("app/api/cmr/[cmr]/route.ts", "utf8");
const detail = readFileSync("app/dashboard/epod-cmr/[cmr]/CmrDocumentWorkspace.tsx", "utf8");
const creation = readFileSync("app/api/cmr/route.ts", "utf8");
const native = readFileSync("app/api/regulatory/cmr/[cmr]/native/route.ts", "utf8");
const source = route.slice(route.indexOf("type Canonical = "));
const project = new Function(stripTypeScriptTypes(source) + "\nreturn projectCanonicalDocument;")();
const document = Object.freeze({ sender: "E", recipient: "D", carrier: "C", pickup_location: "Muelle A", delivery_location: "Muelle B", metadata: {} });
const empty = { expeditions: [], parties: [], goodsLines: [], clauses: [], attachments: [], signatures: [] };
const parties = [
  { role: "sender", legal_name: "E Legal", address: "Sede E" },
  { role: "consignee", legal_name: "D Legal", address: "Sede D" },
];

test("canonical party names and distinct addresses never replace persisted transport places", () => {
  const view = project(document, { ...empty, parties });
  assert.equal(view.sender, "E Legal");
  assert.equal(view.recipient, "D Legal");
  assert.equal(view.pickup_location, "Muelle A");
  assert.equal(view.delivery_location, "Muelle B");
  assert.equal(readCmrPartyAddress(parties, "sender"), "Sede E");
  assert.equal(readCmrPartyAddress(parties, "consignee"), "Sede D");
});

test("legacy and equal addresses retain original physical places", () => {
  assert.deepEqual(project(document, empty), document);
  const same = [{ ...parties[0], address: "Muelle A" }, { ...parties[1], address: "Muelle B" }];
  const view = project(document, { ...empty, parties: same });
  assert.equal(view.pickup_location, "Muelle A");
  assert.equal(view.delivery_location, "Muelle B");
  assert.equal(readCmrPartyAddress(same, "sender"), "Muelle A");
});

test("partial addresses never cause one side of the physical route to change", () => {
  const partial = [{ ...parties[0], address: null }, parties[1]];
  const view = project(document, { ...empty, parties: partial });
  assert.equal(view.pickup_location, "Muelle A");
  assert.equal(view.delivery_location, "Muelle B");
  assert.equal(readCmrPartyAddress(partial, "sender"), "Dirección no registrada");
  assert.equal(readCmrPartyAddress(partial, "consignee"), "Sede D");
});

test("missing and malformed party addresses report missing, never fabricate a location", () => {
  for (const input of [null, undefined, {}, [], [null, 4], [{ role: "sender", address: 7 }], [{ role: "sender", address: "   " }], [parties[1]]]) {
    assert.equal(readCmrPartyAddress(input, "sender"), "Dirección no registrada");
  }
  assert.equal(readCmrPartyAddress([null, { role: "sender", address: "  Sede E   " }], "sender"), "Sede E");
});

test("view assigns independent party addresses and original places to printed fields", () => {
  assert.ok(detail.includes('remitenteDireccion:readCmrPartyAddress(result.canonical?.parties,"sender")'));
  assert.ok(detail.includes('destinatarioDireccion:readCmrPartyAddress(result.canonical?.parties,"consignee")'));
  assert.ok(detail.includes("carga:item.pickup_location,entrega:item.delivery_location"));
  assert.ok(detail.includes("{doc.remitenteDireccion}"));
  assert.ok(detail.includes("{doc.destinatarioDireccion}"));
  assert.ok(detail.includes("{doc.carga}"));
  assert.ok(detail.includes("{doc.entrega}"));
});

test("issuance and native DeCA sources retain existing original places", () => {
  assert.ok(creation.includes("pickup_location: input.carga!.trim()"));
  assert.ok(creation.includes("delivery_location: input.entrega!.trim()"));
  assert.ok(native.includes('origin: document.pickup_location ?? ""'));
  assert.ok(native.includes('destination: document.delivery_location ?? ""'));
});
