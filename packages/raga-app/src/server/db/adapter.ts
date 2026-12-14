import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

export type SqlParam = SQLInputValue;

export interface DatabaseRunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

export interface PreparedStatement<TRow extends Record<string, unknown> = Record<string, unknown>> {
  get(...params: SqlParam[]): TRow | undefined;
  all(...params: SqlParam[]): TRow[];
  run(...params: SqlParam[]): DatabaseRunResult;
}

export interface DatabaseAdapter {
  exec(sql: string): void;
  prepare<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
  ): PreparedStatement<TRow>;
  transaction<T>(fn: () => T): T;
  close(): void;
}

/**
 * Synchronous SQLite adapter backed by Node's built-in `node:sqlite` (`DatabaseSync`).
 * Applies Raga's required connection pragmas on open.
 */
export class NodeSqliteAdapter implements DatabaseAdapter {
  private readonly db: DatabaseSync;
  private transactionDepth = 0;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.applyPragmas(filename);
  }

  private applyPragmas(filename: string): void {
    // WAL mode applies to file-backed databases; :memory: silently keeps memory journal mode.
    if (filename !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA temp_store = MEMORY;");
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
  ): PreparedStatement<TRow> {
    const stmt: StatementSync = this.db.prepare(sql);
    return {
      get: (...params: SqlParam[]): TRow | undefined => stmt.get(...params) as TRow | undefined,
      all: (...params: SqlParam[]): TRow[] => stmt.all(...params) as TRow[],
      run: (...params: SqlParam[]): DatabaseRunResult => stmt.run(...params),
    };
  }

  transaction<T>(fn: () => T): T {
    const isOuter = this.transactionDepth === 0;
    const savepoint = `sp_${String(this.transactionDepth)}`;
    this.transactionDepth += 1;

    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE");
    } else {
      this.db.exec(`SAVEPOINT ${savepoint}`);
    }

    try {
      const result = fn();
      if (isOuter) {
        this.db.exec("COMMIT");
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      return result;
    } catch (err) {
      if (isOuter) {
        this.db.exec("ROLLBACK");
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
      throw err;
    } finally {
      this.transactionDepth -= 1;
    }
  }

  close(): void {
    this.db.close();
  }
}

export function openSqliteDatabase(filename: string): DatabaseAdapter {
  return new NodeSqliteAdapter(filename);
}

/**
 * Boot-time smoke check confirming `node:sqlite` (`DatabaseSync`) loads and executes queries
 * inside the active Node/Electron runtime. Returns the SQLite version string.
 */
export function verifyNodeSqliteBoot(): string {
  const db = new DatabaseSync(":memory:");
  try {
    const row = db.prepare("SELECT sqlite_version() AS version").get() as
      | { version?: string }
      | undefined;
    if (typeof row?.version !== "string" || row.version.length === 0) {
      throw new Error("node:sqlite boot smoke failed: sqlite_version() returned empty result");
    }
    return row.version;
  } finally {
    db.close();
  }
}
