import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, "../..");
export const MIGRATIONS_DIR = resolve(REPO_ROOT, "supabase/migrations");
export const BOOTSTRAP_DIR = resolve(REPO_ROOT, "supabase/bootstrap");
export const GIT_ONLY_DIR = resolve(BOOTSTRAP_DIR, "git-only-sql");

export const VALID_BOOTSTRAP_PHASES = new Set(["precore", "postcore"]);
const SAFE_LOOPBACK_QUERY_KEYS = new Set(["sslmode"]);
const SAFE_LOOPBACK_SSLMODES = new Set(["disable", "allow", "prefer"]);
const ENV_PRESERVE_EXACT = new Set([
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "LANG",
  "TZ",
  "SYSTEMROOT",
  "COMSPEC",
]);
const REDIRECTING_LIBPQ_PREFIXES = ["PG", "PSQL"];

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

function assertLiteralHostPort(hostPort) {
  if (!hostPort || hostPort.includes(",") || hostPort.includes("%")) {
    throw new Error(`Invalid or non-loopback PostgreSQL host authority: ${hostPort}`);
  }

  let portStr;
  if (hostPort.startsWith("[")) {
    const m = /^\[::1\](?::([0-9]*))?$/.exec(hostPort);
    if (!m) {
      throw new Error(`Refusing non-loopback bootstrap target host: ${hostPort}`);
    }
    portStr = m[1];
  } else {
    const colonIdx = hostPort.indexOf(":");
    const host = colonIdx === -1 ? hostPort : hostPort.slice(0, colonIdx);
    portStr = colonIdx === -1 ? undefined : hostPort.slice(colonIdx + 1);
    if (host !== "127.0.0.1" && host.toLowerCase() !== "localhost") {
      throw new Error(`Refusing non-loopback bootstrap target host: ${host}`);
    }
  }

  if (portStr !== undefined) {
    if (!/^[1-9][0-9]{0,4}$/.test(portStr)) {
      throw new Error(`Invalid literal PostgreSQL port: ${portStr}`);
    }
    const port = Number(portStr);
    if (port < 1 || port > 65535) {
      throw new Error(`Invalid literal PostgreSQL port range: ${portStr}`);
    }
  }
}

function assertCleanLocalQueryParams(rawQuery) {
  if (!rawQuery) return;
  const seenKeys = new Set();
  for (const pair of rawQuery.split("&")) {
    if (!pair) {
      throw new Error("Empty query parameter in PostgreSQL bootstrap URL");
    }
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) {
      throw new Error(`Malformed query parameter in PostgreSQL bootstrap URL: ${pair}`);
    }
    const key = pair.slice(0, eqIdx);
    const val = pair.slice(eqIdx + 1);
    if (key.includes("%") || val.includes("%") || !val) {
      throw new Error(`Forbidden or encoded query parameter in bootstrap URL: ${key}`);
    }
    const lowerKey = key.toLowerCase();
    if (seenKeys.has(lowerKey)) {
      throw new Error(`Duplicate query parameter in bootstrap URL: ${lowerKey}`);
    }
    seenKeys.add(lowerKey);
    if (!SAFE_LOOPBACK_QUERY_KEYS.has(lowerKey)) {
      throw new Error(`Query parameter cannot redirect or configure psql bootstrap URL: ${key}`);
    }
    if (!SAFE_LOOPBACK_SSLMODES.has(val.toLowerCase())) {
      throw new Error(`Unsupported sslmode for literal local PostgreSQL URL: ${val}`);
    }
  }
}

/**
 * Validate a literal local PostgreSQL connection URL fail-closed and return a canonical
 * URL stripped of query parameters and fragments so libpq parameters cannot redirect psql.
 */
export function assertLoopbackDbUrl(dbUrl) {
  if (typeof dbUrl !== "string" || dbUrl.length === 0) {
    throw new Error("Bootstrap PostgreSQL URL must be a non-empty string");
  }
  if (dbUrl !== dbUrl.trim() || /[\s\x00-\x1f\x7f\\#]/.test(dbUrl)) {
    throw new Error("Bootstrap PostgreSQL URL contains forbidden whitespace, control characters, backslash, or fragment");
  }

  const schemeMatch = /^(postgresql|postgres):\/\//i.exec(dbUrl);
  if (!schemeMatch) {
    throw new Error("Bootstrap URL must literally begin with postgresql:// or postgres://");
  }

  const rest = dbUrl.slice(schemeMatch[0].length);
  const slashIdx = rest.indexOf("/");
  const qIdx = rest.indexOf("?");
  if (slashIdx === -1 || (qIdx !== -1 && qIdx < slashIdx)) {
    throw new Error("Bootstrap PostgreSQL URL must specify a literal authority and /<database> path");
  }

  const authority = rest.slice(0, slashIdx);
  const pathPart = qIdx === -1 ? rest.slice(slashIdx) : rest.slice(slashIdx, qIdx);
  const queryPart = qIdx === -1 ? "" : rest.slice(qIdx + 1);

  if (authority.split("@").length > 2) {
    throw new Error("Bootstrap PostgreSQL URL authority contains ambiguous '@' delimiters");
  }
  const atIdx = authority.lastIndexOf("@");
  const hostPort = atIdx === -1 ? authority : authority.slice(atIdx + 1);
  assertLiteralHostPort(hostPort);

  if (!/^\/[A-Za-z0-9_.-]{1,63}$/.test(pathPart) || pathPart.includes("..")) {
    throw new Error(`Invalid literal PostgreSQL database path: ${pathPart}`);
  }
  assertCleanLocalQueryParams(queryPart);

  const u = new URL(dbUrl);
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") {
    throw new Error(`Unsupported PostgreSQL protocol: ${u.protocol}`);
  }
  const parsedHost = u.hostname.toLowerCase();
  if (parsedHost !== "127.0.0.1" && parsedHost !== "localhost" && parsedHost !== "[::1]") {
    throw new Error(`Refusing non-loopback bootstrap target host: ${u.hostname}`);
  }
  if (u.pathname !== pathPart) {
    throw new Error(`Bootstrap PostgreSQL database path changed during normalization: ${u.pathname}`);
  }
  u.search = "";
  u.hash = "";
  return u;
}

/** Return the canonical parameter-free local PostgreSQL connection string for psql. */
export function sanitizeLocalDbUrl(dbUrl) {
  return assertLoopbackDbUrl(dbUrl).toString();
}

/**
 * Strip libpq, psql config, and proxy environment variables that could redirect or alter
 * psql's target, credentials source, options, or startup scripts.
 */
export function sanitizePsqlEnv(sourceEnv = process.env) {
  const clean = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (REDIRECTING_LIBPQ_PREFIXES.some((prefix) => upper.startsWith(prefix))) {
      continue;
    }
    if (upper === "BOOTSTRAP_DB_URL" || upper.endsWith("_PROXY") || upper === "PROXY") {
      continue;
    }
    if (ENV_PRESERVE_EXACT.has(upper) || upper.startsWith("LC_")) {
      clean[key] = value;
    }
  }
  return clean;
}

/** Strictly parse bootstrap CLI flags; requires explicit --phase=precore|postcore. */
export function parseBootstrapArgs(argv, env = process.env) {
  let phase;
  let dbUrl;
  let withLocalStorageImport = false;

  for (const arg of argv) {
    if (arg.startsWith("--phase=")) {
      if (phase !== undefined) {
        throw new Error("Duplicate --phase flag is not allowed");
      }
      phase = arg.slice("--phase=".length);
    } else if (arg.startsWith("--db-url=")) {
      if (dbUrl !== undefined) {
        throw new Error("Duplicate --db-url flag is not allowed");
      }
      dbUrl = arg.slice("--db-url=".length);
    } else if (arg === "--with-local-storage-import") {
      if (withLocalStorageImport) {
        throw new Error("Duplicate --with-local-storage-import flag is not allowed");
      }
      withLocalStorageImport = true;
    } else {
      throw new Error(`Unsupported or malformed bootstrap flag/argument: ${arg}`);
    }
  }

  if (!phase || !VALID_BOOTSTRAP_PHASES.has(phase)) {
    throw new Error("Explicit --phase=precore or --phase=postcore is required (legacy --phase=all is disabled)");
  }
  if (withLocalStorageImport && phase !== "postcore") {
    throw new Error("--with-local-storage-import is strictly restricted to --phase=postcore");
  }

  const rawDbUrl = dbUrl !== undefined ? dbUrl : env.BOOTSTRAP_DB_URL;
  if (!rawDbUrl) {
    throw new Error("Pass --db-url=<postgresql://127.0.0.1:.../db> or set BOOTSTRAP_DB_URL");
  }
  const cleanDbUrl = sanitizeLocalDbUrl(rawDbUrl);

  return { phase, cleanDbUrl, withLocalStorageImport };
}

function runPsqlFile(psqlBin, cleanDbUrl, filePath, cleanEnv) {
  execFileSync(
    psqlBin,
    ["-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", filePath, "-d", cleanDbUrl],
    { stdio: "inherit", env: cleanEnv },
  );
}

function main() {
  const { phase, cleanDbUrl, withLocalStorageImport } = parseBootstrapArgs(
    process.argv.slice(2),
    process.env,
  );
  const psqlBin = process.env.PSQL_BIN || "psql";
  if (/[\s\x00-\x1f\x7f]/.test(psqlBin)) {
    throw new Error("Invalid PSQL_BIN executable path");
  }
  const cleanEnv = sanitizePsqlEnv(process.env);

  if (phase === "precore") {
    runPsqlFile(psqlBin, cleanDbUrl, resolve(BOOTSTRAP_DIR, "01_empty_db_customs_tenant_precore.sql"), cleanEnv);
  } else if (phase === "postcore") {
    runPsqlFile(psqlBin, cleanDbUrl, resolve(BOOTSTRAP_DIR, "02_empty_db_customs_postcore_fks.sql"), cleanEnv);
    if (withLocalStorageImport) {
      runPsqlFile(psqlBin, cleanDbUrl, resolve(GIT_ONLY_DIR, "20260812_local_storage_import.sql"), cleanEnv);
    }
  }
  console.log(`BOOTSTRAP_OK phase=${phase} localStorageImport=${withLocalStorageImport}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
