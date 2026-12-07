export declare const REPO_ROOT: string;
export declare const MIGRATIONS_DIR: string;
export declare const BOOTSTRAP_DIR: string;
export declare const GIT_ONLY_DIR: string;

export interface OrderedMigrationEntry {
  file: string;
  version: string;
  name: string;
  path: string;
}

export declare function collectOrderedMigrations(dir?: string): OrderedMigrationEntry[];
export declare function assertLoopbackDbUrl(dbUrl: string): URL;
