import { describe, expect, it } from 'vitest';
import {
  escapeSqlString,
  sqlBool,
  sqlIdentifier,
  sqlInt,
  sqlJson,
  sqlNullableText,
  sqlText,
} from '../packages/cli/src/scaffold/sql-escape.js';

describe('sql-escape', () => {
  it('escapes empty and normal strings', () => {
    expect(escapeSqlString('')).toBe("''");
    expect(escapeSqlString('hello world')).toBe("'hello world'");
    expect(sqlText('ihatesaas')).toBe("'ihatesaas'");
  });

  it('escapes single quotes and SQL injection attempts', () => {
    expect(escapeSqlString("O'Reilly")).toBe("'O''Reilly'");
    expect(escapeSqlString("'; DROP TABLE links; --")).toBe(
      "'''; DROP TABLE links; --'",
    );
    expect(escapeSqlString("'''")).toBe("''''''''");
  });

  it('strips NUL bytes and encodes control characters as single-line SQLite char()', () => {
    expect(escapeSqlString('abc\u0000def')).toBe("'abcdef'");
    expect(escapeSqlString('line1\nline2')).toBe("'line1' || char(10) || 'line2'");
    expect(escapeSqlString('a\r\nb')).toBe("'a' || char(13) || char(10) || 'b'");
    expect(escapeSqlString('\t')).toBe('char(9)');

    const multiline = "bio's\nsecond\rline";
    const escaped = escapeSqlString(multiline);
    expect(escaped).not.toContain('\n');
    expect(escaped).not.toContain('\r');
    expect(escaped).toBe("'bio''s' || char(10) || 'second' || char(13) || 'line'");
  });

  it('handles unicode and JSON payloads safely', () => {
    expect(sqlText('Café ☕')).toBe("'Café ☕'");
    expect(sqlJson({ title: "It's\na test", ok: true })).toBe(
      '\'{"title":"It\'\'s\\na test","ok":true}\'',
    );
  });

  it('handles nullable text, integers, booleans, and identifiers', () => {
    expect(sqlNullableText(null)).toBe('NULL');
    expect(sqlNullableText(undefined)).toBe('NULL');
    expect(sqlNullableText('hi')).toBe("'hi'");

    expect(sqlInt(42)).toBe('42');
    expect(sqlInt(3.9)).toBe('3');
    expect(() => sqlInt(Number.NaN)).toThrow(TypeError);
    expect(() => sqlInt(Number.POSITIVE_INFINITY)).toThrow(TypeError);

    expect(sqlBool(true)).toBe('1');
    expect(sqlBool(false)).toBe('0');

    expect(sqlIdentifier('click_events')).toBe('"click_events"');
    expect(() => sqlIdentifier('links; DROP TABLE links')).toThrow(TypeError);
  });
});
