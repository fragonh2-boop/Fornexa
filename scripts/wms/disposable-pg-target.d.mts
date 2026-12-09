export interface DisposableTarget { host?: string; database?: string; port?: string | number }
export const DISPOSABLE_DATABASES: readonly string[];
export const LOOPBACK_HOSTS: readonly string[];
export const DESTRUCTIVE_CONFIRM_ENV: string;
export const DESTRUCTIVE_CONFIRM_TOKEN: string;
export function assertDisposableTarget(target?: DisposableTarget, env?: Record<string, string | undefined>, options?: { requireConfirmation?: boolean }): void;
export function clearPgRoutingOverrides(env?: Record<string, string | undefined>): void;
export function disposableConnectionConfig(env?: Record<string, string | undefined>, options?: { requireConfirmation?: boolean }): { host: string; database: string; port: number; user: string; password: string; connectionTimeoutMillis: number };
export function assertDisposableServer(db: { query(sql: string): Promise<{ rows: Record<string, unknown>[] }> }, config: DisposableTarget, env?: Record<string, string | undefined>): Promise<string>;
export function disposableDropGuardSql(config: DisposableTarget, env?: Record<string, string | undefined>): string;
