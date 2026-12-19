import { readFile } from 'node:fs/promises';
import { isCancel, multiselect, password, text } from '@clack/prompts';
import { parse as parseCsvSync } from 'csv-parse/sync';

export class AdapterUserCancelledError extends Error {
  constructor() {
    super('Cancelled by user.');
    this.name = 'AdapterUserCancelledError';
  }
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function slugify(input: string, fallback = 'item'): string {
  const normalized = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || fallback;
}

export interface FriendlyFetchContext {
  service: string;
  tokenHint: string;
  fallbackHint: string;
}

export async function fetchWithFriendlyErrors(
  url: string,
  init: RequestInit,
  ctx: FriendlyFetchContext,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(15000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Network error contacting ${ctx.service}: ${msg}. Check your connection or pass ${ctx.fallbackHint}.`,
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `${ctx.service} rejected your credentials (HTTP ${response.status}). ${ctx.tokenHint} Or use ${ctx.fallbackHint}.`,
    );
  }

  if (response.status === 429) {
    throw new Error(
      `${ctx.service} rate-limited the request (HTTP 429). Wait a minute and retry, or pass ${ctx.fallbackHint}.`,
    );
  }

  if (!response.ok) {
    const bodySnippet = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error(
      `${ctx.service} returned HTTP ${response.status}${bodySnippet ? `: ${bodySnippet}` : ''}. ${ctx.fallbackHint}`,
    );
  }

  return response;
}

export function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isLikelyPlaceholderUrl(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return (
    lower.includes('abc-defg-hij') ||
    lower.includes('...') ||
    lower.includes('<your-') ||
    lower.includes('/your-') ||
    lower.includes('example.com/')
  );
}

export async function parseCsvFile(
  filePath: string,
): Promise<Array<Record<string, string>>> {
  const normalizedPath = stripSurroundingQuotes(filePath);
  const raw = await readFile(normalizedPath, 'utf8');
  return parseCsvSync(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  }) as Array<Record<string, string>>;
}

export async function promptRequiredText(opts: {
  message: string;
  placeholder?: string;
  defaultValue?: string;
}): Promise<string> {
  const result = await text({
    message: opts.message,
    placeholder: opts.placeholder,
    defaultValue: opts.defaultValue,
    validate: (val) => (val.trim().length === 0 ? 'This field is required.' : undefined),
  });
  if (isCancel(result)) {
    throw new AdapterUserCancelledError();
  }
  return result.trim();
}

export async function promptOptionalText(opts: {
  message: string;
  placeholder?: string;
  defaultValue?: string;
}): Promise<string | undefined> {
  const result = await text({
    message: opts.message,
    placeholder: opts.placeholder,
    defaultValue: opts.defaultValue,
  });
  if (isCancel(result)) {
    throw new AdapterUserCancelledError();
  }
  const trimmed = result.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export async function promptPasswordToken(opts: {
  message: string;
}): Promise<string> {
  const result = await password({
    message: opts.message,
    validate: (val) => (val.trim().length === 0 ? 'Token is required.' : undefined),
  });
  if (isCancel(result)) {
    throw new AdapterUserCancelledError();
  }
  return result.trim();
}

export async function promptSelectItems<T extends { id: string; label: string }>(
  items: T[],
  message: string,
): Promise<T[]> {
  if (items.length <= 1) return items;
  const selectedIds = await multiselect({
    message,
    options: items.map((item) => ({
      value: item.id,
      label: item.label,
    })),
    initialValues: items.map((item) => item.id),
    required: true,
  });
  if (isCancel(selectedIds)) {
    throw new AdapterUserCancelledError();
  }
  const chosen = new Set(selectedIds);
  return items.filter((item) => chosen.has(item.id));
}
