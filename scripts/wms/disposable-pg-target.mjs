// Shared preflight for destructive, synthetic-only WMS E2 harnesses.
export const DISPOSABLE_DATABASES = Object.freeze(["fornexa_e2_test", "fornexa_apply_test", "fornexa_test"]);
export const LOOPBACK_HOSTS = Object.freeze(["127.0.0.1", "localhost", "::1"]);
export const DESTRUCTIVE_CONFIRM_ENV = "FORNEXA_DISPOSABLE_DB_CONFIRM";
export const DESTRUCTIVE_CONFIRM_TOKEN = "DROP_ALL_SCHEMAS_ON_DISPOSABLE_DB";

function portNumber(value) {
  if ((typeof value !== "string" && typeof value !== "number") ||
      !/^[1-9]\d{0,4}$/.test(String(value)) ||
      !Number.isSafeInteger(Number(value)) || Number(value) > 65535) {
    throw new Error("[SECURITY_FATAL MUST-G5] Invalid PostgreSQL port; expected a decimal integer in 1..65535.");
  }
  return Number(value);
}

export function assertDisposableTarget({ host, database, port = 5432 } = {}, env = process.env, { requireConfirmation = true } = {}) {
  if (!LOOPBACK_HOSTS.includes(host)) {
    throw new Error("[SECURITY_FATAL MUST-G5] Host is not loopback. Refusing destructive harness.");
  }
  if (!DISPOSABLE_DATABASES.includes(database)) {
    throw new Error("[SECURITY_FATAL MUST-G5] Database is not in the disposable allowlist. Refusing destructive harness.");
  }
  const actualPort = portNumber(port);
  // CI uses 5432. A private local fixture explicitly pins its allocated port;
  // an inherited PGPORT by itself never expands this allowlist.
  const allowedPort = portNumber(env.FORNEXA_DISPOSABLE_PGPORT ?? 5432);
  if (actualPort !== allowedPort) {
    throw new Error("[SECURITY_FATAL MUST-G5] PostgreSQL port is not in the disposable port allowlist.");
  }
  if (requireConfirmation && env[DESTRUCTIVE_CONFIRM_ENV] !== DESTRUCTIVE_CONFIRM_TOKEN) {
    throw new Error("[SECURITY_FATAL MUST-G5] " + DESTRUCTIVE_CONFIRM_ENV + " must equal " + DESTRUCTIVE_CONFIRM_TOKEN + ".");
  }
}

export function clearPgRoutingOverrides(env = process.env) {
  for (const key of ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"]) delete env[key];
}

export function disposableConnectionConfig(env = process.env, options = {}) {
  // The driver can inspect process.env internally, so discard inherited routing
  // overrides there and never forward them in the explicit connection config.
  clearPgRoutingOverrides();
  const config = {
    host: env.PGHOST ?? "127.0.0.1",
    port: env.PGPORT ?? 5432,
    user: env.PGUSER ?? "postgres",
    password: env.PGPASSWORD ?? "synthetic-ci-password",
    database: env.PGDATABASE ?? "fornexa_e2_test",
    connectionTimeoutMillis: 5000,
  };
  assertDisposableTarget(config, env, options);
  return { ...config, port: portNumber(config.port) };
}

export async function assertDisposableServer(db, config, env = process.env) {
  const result = await db.query("select current_database() as db, inet_server_port() as port, version() as version, current_setting('server_version_num') as version_num;");
  const row = result.rows[0];
  if (!row || row.db !== config.database || !DISPOSABLE_DATABASES.includes(row.db)) {
    throw new Error("[SECURITY_FATAL MUST-G5] Server current_database()='" + row?.db + "' does not match the disposable target.");
  }
  if (row.port !== config.port) {
    throw new Error("[SECURITY_FATAL MUST-G5] Server port does not match the pinned disposable target.");
  }
  const versionNumber = Number(row.version_num);
  if (env.REQUIRE_PG17 === "true" && (!/^PostgreSQL 17\./.test(row.version ?? "") ||
      !Number.isInteger(versionNumber) || versionNumber < 170000 || versionNumber >= 180000)) {
    throw new Error("[SECURITY_FATAL MUST-G5] PostgreSQL 17 certification required before schema reset.");
  }
  return row.version;
}

export function disposableDropGuardSql(config, env = process.env) {
  assertDisposableTarget(config, env, { requireConfirmation: false });
  const allowed = DISPOSABLE_DATABASES.map(database => "'" + database + "'").join(", ");
  return "if current_database() not in (" + allowed + ") then\n" +
    "raise exception '[SECURITY_FATAL MUST-G5] Refusing schema reset on non-disposable database %', current_database();\n" +
    "end if;\n" +
    "if current_database() <> '" + config.database + "' then\n" +
    "raise exception '[SECURITY_FATAL MUST-G5] Disposable database identity changed'; end if;\n" +
    "if inet_server_port() is distinct from " + Number(config.port ?? 5432) + " then\n" +
    "raise exception '[SECURITY_FATAL MUST-G5] Disposable port identity changed'; end if;\n" +
    (env.REQUIRE_PG17 === "true"
      ? "if current_setting('server_version_num')::integer / 10000 <> 17 then\n" +
        "raise exception '[SECURITY_FATAL MUST-G5] PostgreSQL 17 required'; end if;\n"
      : "");
}
