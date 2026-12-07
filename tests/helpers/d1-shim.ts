import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * Lightweight Cloudflare D1Database test shim backed by Node 24's built-in
 * `node:sqlite` (`DatabaseSync`). Executes real SQLite migrations & queries.
 */
class ShimPreparedStatement {
  private params: SQLInputValue[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.params = values.map((v) =>
      v === undefined ? null : (v as SQLInputValue),
    );
    return this as unknown as D1PreparedStatement;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const results = stmt.all(...this.params) as T[];
    return {
      results,
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      results: [] as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        changed_db: Number(info.changes) > 0,
        changes: Number(info.changes),
      },
    };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const rows = (await this.all<Record<string, unknown>>()).results;
    return rows.map((r) => Object.values(r) as unknown as T);
  }
}

export function createSqliteD1Shim(sqlScripts: string[] = []): {
  d1: D1Database;
  rawDb: DatabaseSync;
} {
  const rawDb = new DatabaseSync(':memory:');
  for (const script of sqlScripts) {
    if (script.trim()) {
      rawDb.exec(script);
    }
  }

  const d1 = {
    prepare(query: string): D1PreparedStatement {
      return new ShimPreparedStatement(rawDb, query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      rawDb.exec('BEGIN');
      try {
        for (const stmt of statements) {
          results.push(await stmt.run<T>());
        }
        rawDb.exec('COMMIT');
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
      return results;
    },
    async exec(query: string): Promise<D1ExecResult> {
      rawDb.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
  };

  return { d1: d1 as unknown as D1Database, rawDb };
}
