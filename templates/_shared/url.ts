/**
 * Strict URL scheme validation to prevent open-redirect and XSS vectors
 * (`javascript:`, `data:`, `vbscript:`, etc.) across all 5 templates.
 */

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export function normalizeSafeHttpUrl(raw: string): string | null {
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

export function assertSafeHttpUrl(raw: string): string {
  const normalized = normalizeSafeHttpUrl(raw);
  if (!normalized) {
    throw new Error('Invalid URL: only http:// and https:// URLs are allowed');
  }
  return normalized;
}
