import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../app/api/telematics/health/route.ts", import.meta.url), "utf8");
const start = source.indexOf("export async function GET(request: NextRequest) {");
assert.ok(start >= 0);
const handler = source.slice(start).replace("export async function GET(request: NextRequest)", "async function GET(request)");
const run = new Function(
  "request", "NextResponse", "getProviderReadiness", "probeProvider", "telematicsProviders", "getAuthenticatedContext",
  handler + "\nreturn GET(request);",
);

const provider = { id: "FAKE", slug: "fake", name: "Ficticio", readiness: "PUBLIC_MODEL", auth: "Ficticio", capabilities: [], endpoints: [], documentationUrl: "https://example.invalid" };
const readiness = [{ provider: "Ficticio", slug: "fake", configured: false, missingEnv: [], publicContract: "PUBLIC_MODEL", executableProbe: false }];
type ProbeResult = { ok: boolean; status: number; message: string };

async function invoke(query: string, authenticated = false, result: ProbeResult = { ok: true, status: 204, message: "Ficticio" }, authThrows = false) {
  const calls = { auth: 0, registry: 0, probe: [] as string[] };
  const response = await run(
    { nextUrl: { searchParams: new URLSearchParams(query) } },
    { json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) =>
      ({ body, status: init?.status ?? 200, headers: init?.headers ?? {} }) },
    () => { calls.registry++; return readiness; },
    async (slug: string) => { calls.probe.push(slug); return result; },
    [provider],
    async () => { calls.auth++; if (authThrows) throw new Error("Ficticio"); return authenticated ? { tenantId: "tenant-a", userId: "user-a", role: "VIEWER" } : null; },
  );
  return { response, calls };
}

test("actual probe route rejects unauthenticated requests before reading registry or calling provider", async () => {
  for (const q of ["provider=fake&probe=1", "provider=UNKNOWN&probe=1", "provider=fake&probe=%31", "provider=fake&probe=1&probe=0"]) {
    const { response, calls } = await invoke(q);
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: "No autorizado." });
    assert.equal(response.headers["Cache-Control"], "private, no-store");
    assert.deepEqual(calls, { auth: 1, registry: 0, probe: [] });
  }
});

test("normal authentication helper is used, not review fallback or a new role check", () => {
  assert.match(source, /import \{ getAuthenticatedContext \} from "@\/lib\/auth-context";/);
  assert.doesNotMatch(source, /getAuthenticatedOrReviewContext|auth\.role|role ===/);
});

test("registry and non-probe query variants do not authenticate or call remote provider", async () => {
  for (const q of ["", "provider=fake", "probe=1", "provider=&probe=1", "provider=fake&Probe=1", "Provider=fake&probe=1", "provider=fake&probe=true", "provider=fake&probe=01", "provider=fake&probe=0&probe=1"]) {
    const { response, calls } = await invoke(q);
    assert.equal(response.status, 200);
    assert.equal(response.headers["Cache-Control"], "private, no-store");
    assert.deepEqual(calls, { auth: 0, registry: 1, probe: [] });
    assert.deepEqual(response.body, { service: "fornexa-telematics", status: "ready", providers: [{ ...provider, configuration: readiness[0] }] });
  }
});

test("authenticated valid probe preserves provider result/status and never caches", async () => {
  for (const status of [204, 302, 401, 404, 428, 502]) {
    const result = { ok: status < 300, status, message: "Ficticio" };
    const { response, calls } = await invoke("provider=FAKE&probe=1", true, result);
    assert.deepEqual(calls, { auth: 1, registry: 0, probe: ["FAKE"] });
    assert.equal(response.status, status >= 400 ? status : 200);
    assert.deepEqual(response.body, { service: "fornexa-telematics", provider: "FAKE", ...result });
    assert.equal(response.headers["Cache-Control"], "private, no-store");
  }
});

test("auth rejection cannot trigger provider if helper unexpectedly throws", async () => {
  let probes = 0;
  await assert.rejects(() => run(
    { nextUrl: { searchParams: new URLSearchParams("provider=fake&probe=1") } },
    { json: () => ({}) }, () => readiness,
    async () => { probes++; return { status: 200 }; }, [provider],
    async () => { throw new Error("Ficticio"); },
  ));
  assert.equal(probes, 0);
});
