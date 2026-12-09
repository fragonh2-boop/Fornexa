export function sha256(source: string): string;
export function stripExteriorTx(source: string): {
  totalStatements: number;
  innerStatements: string[];
  innerStatementCount: number;
  effectiveBodySql: string;
  effectiveBodySha256: string;
};
export { assertDisposableTarget, DISPOSABLE_DATABASES, LOOPBACK_HOSTS, DESTRUCTIVE_CONFIRM_ENV, DESTRUCTIVE_CONFIRM_TOKEN } from "./disposable-pg-target.mjs";
interface QueryResult { rows: Record<string, unknown>[] }
interface HarnessClient {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string): Promise<QueryResult | QueryResult[]>;
}
export function runContingencyHarness(options?: {
  useRealPostgres?: boolean;
  pgDriver?: { Client: new (config: Record<string, string | number>) => HarnessClient };
  env?: Record<string, string | undefined>;
  skipReceipt?: boolean;
}): Promise<Record<string, unknown>>;
