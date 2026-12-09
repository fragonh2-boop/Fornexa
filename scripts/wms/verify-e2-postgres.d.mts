import type { DisposableTarget } from "./disposable-pg-target.mjs";

interface QueryResult { rows: Record<string, unknown>[] }
interface HarnessClient {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(sql: string): Promise<QueryResult | QueryResult[]>;
}
export function validateIsolation(target?: DisposableTarget, env?: Record<string, string | undefined>): void;
export function validateDisposableDatabase(client: HarnessClient, type: string): Promise<void>;
export function runE2Harness(options?: {
  db?: HarnessClient;
  clientType?: "pg-socket" | "pglite-wasm";
  config?: DisposableTarget;
  pgDriver?: { Client: new (config: Record<string, string | number>) => HarnessClient };
  env?: Record<string, string | undefined>;
  skipReceipt?: boolean;
}): Promise<Record<string, unknown>>;
export function getE2ExpectedCases(clientType?: string): { case: string; title: string }[];
export const E2_HARNESS_EXPECTED_CASES: { case: string; title: string }[];
export function checkIsDirectExecution(argv1?: string, metaUrl?: string): boolean;
export const isDirectExecution: boolean;
