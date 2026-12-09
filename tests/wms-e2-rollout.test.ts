import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { isWmsE2Enabled, isWmsE2Action } from "../lib/wms-e2-rollout.ts";
import { WMS_ERROR_CODES, executeWmsActionApi, wmsRpcFailure } from "../lib/wms.ts";

test("only the exact server opt-in enables E2; C3 replenishment remains available", () => {
  const previous = process.env.FORNEXA_WMS_E2_ENABLED;
  try {
    for (const value of [undefined, "", "false", "1", "TRUE"]) {
      if (value === undefined) delete process.env.FORNEXA_WMS_E2_ENABLED;
      else process.env.FORNEXA_WMS_E2_ENABLED = value;
      assert.equal(isWmsE2Enabled(), false);
    }
    process.env.FORNEXA_WMS_E2_ENABLED = "true";
    assert.equal(isWmsE2Enabled(), true);
    assert.equal(isWmsE2Action("REPLENISH", { task_id: "task" }), false);
    assert.equal(
      isWmsE2Action("REPLENISH", { warehouse_id: "wh", product_id: "prod", destination_bin_id: "bin", quantity: 5 }),
      false,
    );
    assert.equal(isWmsE2Action("REPLENISH", { proposal_id: "proposal" }), true);
    assert.equal(isWmsE2Action("LOAD", {}), false);
  } finally {
    if (previous === undefined) delete process.env.FORNEXA_WMS_E2_ENABLED;
    else process.env.FORNEXA_WMS_E2_ENABLED = previous;
  }
});

test("WMS_E2_DISABLED maps to HTTP 409 while keeping 30 closed §3.1 error codes", () => {
  assert.equal(WMS_ERROR_CODES.length, 30);
  const mapped = wmsRpcFailure({ message: "ERROR: WMS_E2_DISABLED" });
  assert.equal(mapped.status, 409);
  assert.equal(mapped.code, "WMS_E2_DISABLED");
});

test("executeWmsActionApi aligns with route rollout gate and preserves C3 task and manual REPLENISH contracts", async () => {
  const previous = process.env.FORNEXA_WMS_E2_ENABLED;
  try {
    delete process.env.FORNEXA_WMS_E2_ENABLED;
    let calls = 0;
    const executor = async () => {
      calls++;
      return { ok: true };
    };
    const operator = { userId: "u-op", tenantId: "t-1", role: "OPERATOR" };
    const planner = { userId: "u-pl", tenantId: "t-1", role: "PLANNER" };
    const post = (body: Record<string, unknown>) =>
      new Request("https://localhost/api/wms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const e2Res = await executeWmsActionApi(post({ action: "EVALUATE_REPLENISHMENT", payload: { warehouse_id: "w-1" } }), planner, executor);
    assert.equal(e2Res.status, 409);
    assert.equal((await e2Res.json() as { code: string }).code, "WMS_E2_DISABLED");
    assert.equal(calls, 0);

    for (const [auth, body] of [
      [operator, { action: "REPLENISH", payload: { task_id: "task-c3" } }],
      [planner, { action: "CONFIRM_TASK", payload: { task_id: "task-c3" } }],
      [operator, { action: "REPLENISH", payload: { warehouse_id: "w-1", product_id: "p-1", destination_bin_id: "b-1", quantity: 10 } }],
    ] as const) {
      const okRes = await executeWmsActionApi(post(body), auth, executor);
      assert.equal(okRes.status, 200);
    }
    assert.equal(calls, 3);
  } finally {
    if (previous === undefined) delete process.env.FORNEXA_WMS_E2_ENABLED;
    else process.env.FORNEXA_WMS_E2_ENABLED = previous;
  }
});

test("DB E2 rollout guard defaults OFF, denies operational writes to flag, exposes no activation RPC, and separates E2 vs legacy tasks", () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, "../supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql"),
    "utf8",
  );
  assert.match(sql, /create table if not exists private\.wms_rollout_flags/i);
  assert.match(sql, /values\s*\('wms_e2_enabled',\s*false\)/i);
  assert.match(sql, /revoke all on table private\.wms_rollout_flags from public,\s*anon,\s*authenticated/i);
  assert.match(sql, /revoke all on table private\.wms_rollout_flags from service_role/i);
  assert.doesNotMatch(sql, /create\s+(?:or\s+replace\s+)?function\s+[^\s(]*(?:enable|set|toggle)[^\s(]*rollout|fornexa_set_wms_e2|fornexa_enable_wms_e2/i);
  for (const fn of [
    "fornexa_wms_evaluate_replenishment",
    "fornexa_wms_approve_proposal",
    "fornexa_wms_reject_proposal",
    "fornexa_wms_cancel_proposal",
    "fornexa_wms_replenish",
    "fornexa_wms_action",
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${fn}\\(`, "i"), fn);
  }
  assert.match(sql, /_e2_atomic_tx_guard \(ok boolean\) on commit drop/i);
  assert.match(sql, /WMS_E2_SINGLE_TRANSACTION_REQUIRED/);
  assert.doesNotMatch(sql, /^\s*(?:begin|commit);\s*$/im);
  for (const trigFn of [
    "fornexa_validate_proposal_bins",
    "fornexa_wms_cascade_rule_deactivation",
    "fornexa_protect_quant_received_at",
  ]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${trigFn}\\(\\) from public, anon, authenticated`, "i"), trigFn);
  }
  assert.match(sql, /v_task\.proposal_id is not null or exists/i);
  assert.match(sql, /wp\.task_id = v_task\.id/i);
});
