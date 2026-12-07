import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, "../..");
export const MIGRATIONS_DIR = resolve(REPO_ROOT, "supabase/migrations");
export const BOOTSTRAP_DIR = resolve(REPO_ROOT, "supabase/bootstrap");
export const GIT_ONLY_DIR = resolve(BOOTSTRAP_DIR, "git-only-sql");

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/** Parse `<version>_<name>.sql` and assert natural sort agrees with `(version, name)` order. */
export function collectOrderedMigrations(dir = MIGRATIONS_DIR) {
  const raw = readdirSync(dir).filter((f) => f.endsWith(".sql"));
  const parsed = raw.map((file) => {
    const match = /^([0-9]+)_([a-z0-9_]+)\.sql$/.exec(file);
    if (!match) {
      throw new Error(`Invalid active migration filename in ${dir}: ${file}`);
    }
    return { file, version: match[1], name: match[2], path: resolve(dir, file) };
  });

  const lexOrder = [...parsed].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const versionOrder = [...parsed].sort((a, b) => {
    if (a.version !== b.version) return a.version < b.version ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  for (let i = 0; i < lexOrder.length; i++) {
    if (lexOrder[i].file !== versionOrder[i].file) {
      throw new Error(
        `Order mismatch at index ${i}: lex=${lexOrder[i].file} vs version=${versionOrder[i].file}`,
      );
    }
  }

  const seenVersions = new Set();
  for (const m of versionOrder) {
    if (seenVersions.has(m.version)) {
      throw new Error(`Duplicate migration version prefix detected: ${m.version} (${m.file})`);
    }
    seenVersions.add(m.version);
  }
  return versionOrder;
}

export function assertLoopbackDbUrl(dbUrl) {
  const u = new URL(dbUrl);
  if (!ALLOWED_LOOPBACK_HOSTS.has(u.hostname)) {
    throw new Error(`Refusing non-loopback bootstrap target host: ${u.hostname}`);
  }
  return u;
}

function runPsqlFile(psqlBin, dbUrl, filePath) {
  execFileSync(psqlBin, [dbUrl, "-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", filePath], {
    stdio: "inherit",
  });
}

function main() {
  const args = new Set(process.argv.slice(2));
  const dbArg = process.argv.find((a) => a.startsWith("--db-url="));
  const dbUrl = dbArg ? dbArg.slice("--db-url=".length) : process.env.BOOTSTRAP_DB_URL;
  if (!dbUrl) {
    throw new Error("Pass --db-url=<postgresql://127.0.0.1:.../db> or set BOOTSTRAP_DB_URL");
  }
  assertLoopbackDbUrl(dbUrl);

  const psqlBin = process.env.PSQL_BIN || "psql";
  const phase = process.argv.find((a) => a.startsWith("--phase="))?.slice("--phase=".length) ?? "all";
  const withLocalStorageImport = args.has("--with-local-storage-import");

  if (phase === "precore" || phase === "all") {
    runPsqlFile(psqlBin, dbUrl, resolve(BOOTSTRAP_DIR, "01_empty_db_customs_tenant_precore.sql"));
  }
  if (phase === "postcore" || phase === "all") {
    runPsqlFile(psqlBin, dbUrl, resolve(BOOTSTRAP_DIR, "02_empty_db_customs_postcore_fks.sql"));
  }
  if (withLocalStorageImport) {
    runPsqlFile(psqlBin, dbUrl, resolve(GIT_ONLY_DIR, "20260812_local_storage_import.sql"));
  }
  console.log(`BOOTSTRAP_OK phase=${phase} localStorageImport=${withLocalStorageImport}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
