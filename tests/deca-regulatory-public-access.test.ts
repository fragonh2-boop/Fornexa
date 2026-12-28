import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { createHash } from "node:crypto";

const helper = readFileSync("lib/regulatory-documents.ts", "utf8");
const lifecycle = readFileSync("lib/regulatory-lifecycle.ts", "utf8");
const telemetry = readFileSync("lib/platform-telemetry.ts", "utf8");
const artifactRoute = readFileSync("app/api/regulatory/cmr/[cmr]/artifact/route.ts", "utf8");
const accessRoute = readFileSync("app/api/regulatory/artifacts/[artifact]/access/route.ts", "utf8");
const publicRoute = readFileSync("app/regulatory/d/[token]/route.ts", "utf8");
const migration = readFileSync("supabase/migrations/20260905051522_deca_regulatory_storage.sql", "utf8");

test("DeCA Storage is private, PDF-only and capped at 5 MB", () => {
  assert.match(migration, /'regulatory-documents'/);
  assert.match(migration, /false,/);
  assert.match(migration, /5242880/);
  assert.match(migration, /application\/pdf/);
});

test("artifact intake uses normal authenticated tenant context and excludes REVIEW fallback", () => {
  assert.match(artifactRoute, /getAuthenticatedContext/);
  assert.doesNotMatch(artifactRoute, /getAuthenticatedOrReviewContext/);
  assert.match(artifactRoute, /new Set\(\["OWNER", "ADMIN"\]\)/);
  assert.match(artifactRoute, /\.eq\("tenant_id", authenticated\.tenantId\)/);
  assert.match(artifactRoute, /upsert: false/);
  assert.match(artifactRoute, /supersedes_artifact_id/);
  assert.match(artifactRoute, /public_access: null/);
});

test("concurrent artifact issuance uses isolated objects and cleans up losing versions", () => {
  assert.match(helper, /generateRegulatoryObjectNonce/);
  assert.match(helper, /v\$\{input\.version\}-\$\{input\.objectNonce\}\.pdf/);
  assert.match(artifactRoute, /generateRegulatoryObjectNonce\(\)/);
  assert.match(artifactRoute, /remove\(\[storagePath\]\)/);
  assert.match(artifactRoute, /artifactError\.code === "23505"/);
  assert.match(artifactRoute, /409/);
});

test("public access requires an explicit future public_until and stores only token hash", () => {
  assert.match(accessRoute, /public_until es obligatorio/);
  assert.match(accessRoute, /public_until debe estar en el futuro/);
  assert.match(accessRoute, /sha256Hex\(rawToken\)/);
  assert.match(accessRoute, /token_hash: tokenHash/);
  assert.doesNotMatch(accessRoute, /token_hash: rawToken/);
  assert.match(accessRoute, /siete días naturales tras la finalización del servicio/);
  assert.match(accessRoute, /decaMinimumPublicUntilMs/);
});

test("public resolver is fail-closed and integrity checks the private PDF", () => {
  assert.match(helper, /decaPublicAccessWindowIsUsable/);
  assert.match(lifecycle, /if \(row\.deactivated_at \|\| !row\.public_until\) return false/);
  assert.match(lifecycle, /publicUntil < now/);
  assert.match(lifecycle, /publicUntil < minimumPublicUntil/);
  assert.doesNotMatch(lifecycle, /publicUntil > completedAt \+ sevenDays/);
  assert.match(publicRoute, /Documento no disponible/);
  assert.match(publicRoute, /bytes\.byteLength !== Number\(artifact\.byte_size\)/);
  assert.match(publicRoute, /sha256Hex\(bytes\)/);
  assert.match(publicRoute, /Content-Disposition.*attachment/);
  assert.match(publicRoute, /Referrer-Policy.*no-referrer/);
  assert.doesNotMatch(publicRoute, /createSignedUrl|getPublicUrl/);
});

test("opaque public tokens are generated server-side and raw token is never looked up", () => {
  assert.match(helper, /randomBytes\(REGULATORY_PUBLIC_TOKEN_BYTES\)\.toString\("base64url"\)/);
  assert.match(helper, /const tokenHash = sha256Hex\(token\)/);
  assert.match(helper, /\.eq\("token_hash", tokenHash\)/);
  assert.doesNotMatch(helper, /\.eq\("token_hash", token\)/);
});

test("TLM-1 never persists regulatory bearer capabilities in path or referrer", () => {
  assert.match(telemetry, /\/regulatory\/d\/\[token\]/);
  assert.match(telemetry, /normalizeTelemetryReferrer/);
  assert.match(telemetry, /referrer: normalizeTelemetryReferrer/);
  assert.doesNotMatch(telemetry, /referrer: request\.headers\.get\("referer"\)\?\.split/);
});

test("DeCA: emisión nativa y acceso temporal comparten validación estricta de timestamps", () => {
  const nativeRoute = readFileSync("app/api/regulatory/cmr/[cmr]/native/route.ts", "utf8");
  for (const route of [accessRoute, nativeRoute]) {
    assert.match(route, /parseRegulatoryInstant\(body\.public_until\)/);
    assert.match(route, /parseRegulatoryInstant\(body\.service_completed_at\)/);
    assert.match(route, /fecha ISO válida con zona horaria/);
    assert.doesNotMatch(route, /function parseIso\(/);
  }
});

// Real route and token resolver, using only an isolated server-admin substitute.
let adminCalls = 0;
const tokenHashes: string[] = [];
mock.module(new URL("../lib/supabase-admin.ts", import.meta.url).href, {
  namedExports: {
    createSupabaseAdmin: () => {
      adminCalls++;
      return {
        from(table: string) {
          assert.equal(table, "regulatory_document_access_tokens");
          return {
            select() {
              return {
                eq(column: string, value: string) {
                  assert.equal(column, "token_hash");
                  tokenHashes.push(value);
                  return { maybeSingle: async () => ({ data: null, error: null }) };
                },
              };
            },
          };
        },
      };
    },
  },
});
const { GET: publicGet } = await import("../app/regulatory/d/[token]/route.ts");

function getPublicDocument(token: string) {
  return publicGet(new Request("https://example.test/regulatory/d/test"), {
    params: Promise.resolve({ token }),
  });
}

test("DeCA: parámetros de token malformados devuelven 404 privado sin consultar datos", async () => {
  adminCalls = 0;
  tokenHashes.length = 0;
  const cases = ["%", "%ZZ", "%E0%A4%A", "%FF", "%25", "short"];
  for (const token of cases) {
    const response = await getPublicDocument(token);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "Documento no disponible.");
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  }
  assert.equal(adminCalls, 0);
  assert.deepEqual(tokenHashes, []);
});

test("DeCA: token válido inexistente conserva resolución por SHA-256 y 404 privado", async () => {
  adminCalls = 0;
  tokenHashes.length = 0;
  const token = "A".repeat(43);
  const response = await getPublicDocument(token);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "Documento no disponible.");
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(adminCalls, 1);
  assert.deepEqual(tokenHashes, [createHash("sha256").update(token).digest("hex")]);
});
