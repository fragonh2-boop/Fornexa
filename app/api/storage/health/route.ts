import { NextResponse } from "next/server";
import { getAuthenticatedOrReviewContext } from "@/lib/auth-context";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { storageProbeFailure } from "@/lib/storage-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requiredTables = [
  "tenants",
  "parties",
  "orders",
  "delivery_notes",
  "expeditions",
  "trips",
  "trip_stops",
  "cmr_documents",
] as const;

export async function GET() {
  const auth = await getAuthenticatedOrReviewContext();
  if (!auth) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  try {
    const supabase = createSupabaseAdmin();
    const checks = await Promise.all(requiredTables.map(async table => {
      const { error, count, status } = await supabase.from(table).select("*", { count: "exact", head: true });
      return { table, failure: storageProbeFailure({ error, count, status }) };
    }));
    const failedChecks = checks.flatMap(check => check.failure === null ? [] : [{ table: check.table, reason: check.failure }]);

    return NextResponse.json({
      service: "fornexa-operational-storage",
      status: failedChecks.length ? "CHECK_FAILED" : "READY",
      database: "supabase-postgresql",
      schemaReady: failedChecks.length === 0,
      tables: checks.filter(check => check.failure === null).map(check => check.table),
      ...(failedChecks.length ? { failedChecks } : { missing: [] }),
    }, { status: failedChecks.length ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({
      service: "fornexa-operational-storage",
      status: "CHECK_FAILED",
      failure: "PROBE_EXCEPTION",
      database: "supabase-postgresql",
      schemaReady: false,
    }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
