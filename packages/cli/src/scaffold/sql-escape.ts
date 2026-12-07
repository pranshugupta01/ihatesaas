/**
 * Deterministic SQLite literal escaping utilities for generating safe
 * single-line `0002_seed.sql` migrations from untrusted SaaS user data.
 */

const SQL_IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Escapes an arbitrary string into a valid SQLite string expression.
 * - Strips NUL bytes (\u0000) which can truncate C-backed SQLite parsers.
 * - Doubles single quotes (' -> '').
 * - Encodes ASCII control characters (< 0x20 and 0x7f) via SQLite `char(n)`
 *   concatenation so every generated SQL statement remains safely single-line.
 */
export function escapeSqlString(value: string): string {
  const cleaned = value.replace(/\u0000/g, '');
  if (cleaned.length === 0) {
    return "''";
  }

  const parts: string[] = [];
  let buffer = '';

  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      if (buffer.length > 0) {
        parts.push(`'${buffer.replace(/'/g, "''")}'`);
        buffer = '';
      }
      parts.push(`char(${code})`);
    } else {
      buffer += cleaned[i];
    }
  }

  if (buffer.length > 0) {
    parts.push(`'${buffer.replace(/'/g, "''")}'`);
  }

  return parts.join(' || ');
}

export function sqlText(value: string): string {
  return escapeSqlString(value);
}

export function sqlNullableText(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  return escapeSqlString(value);
}

export function sqlInt(value: number): string {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Expected finite number for SQL integer, got: ${value}`);
  }
  return String(Math.trunc(value));
}

export function sqlBool(value: boolean): string {
  return value ? '1' : '0';
}

export function sqlJson(value: unknown): string {
  return escapeSqlString(JSON.stringify(value));
}

export function sqlIdentifier(name: string): string {
  if (!SQL_IDENTIFIER_RE.test(name)) {
    throw new TypeError(`Invalid SQL identifier: ${name}`);
  }
  return `"${name}"`;
}
