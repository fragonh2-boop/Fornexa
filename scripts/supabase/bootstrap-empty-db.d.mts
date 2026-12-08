export declare const REPO_ROOT: string;
export declare const MIGRATIONS_DIR: string;
export declare const BOOTSTRAP_DIR: string;
export declare const GIT_ONLY_DIR: string;
export declare const VALID_BOOTSTRAP_PHASES: Set<string>;

export interface OrderedMigrationEntry {
  file: string;
  version: string;
  name: string;
  path: string;
}

export interface ParsedBootstrapArgs {
  phase: "precore" | "postcore";
  cleanDbUrl: string;
  withLocalStorageImport: boolean;
}

export declare function collectOrderedMigrations(dir?: string): OrderedMigrationEntry[];
export declare function assertLoopbackDbUrl(dbUrl: string): URL;
export declare function sanitizeLocalDbUrl(dbUrl: string): string;
export declare function sanitizePsqlEnv(sourceEnv?: Record<string, string | undefined>): Record<string, string>;
export declare function parseBootstrapArgs(argv: string[], env?: Record<string, string | undefined>): ParsedBootstrapArgs;
