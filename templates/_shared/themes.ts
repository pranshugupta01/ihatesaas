export type ThemeName = 'minimal-light' | 'midnight-dark' | 'paper';

export const FAVICON_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='4' fill='%2316181D'/%3E%3Cpath d='M5 4v8M11 4v8M5 8h6' stroke='%23F4F4F5' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E";

export interface ThemeTokens {
  bg: string;
  bgGlow: string;
  surface: string;
  surfaceElevated: string;
  surfaceHover: string;
  text: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentFg: string;
  focusAccent: string;
  success: string;
  danger: string;
  dangerFg: string;
  warning: string;
  ring: string;
  radius: string;
  radiusLg: string;
  shadow: string;
  shadowHover: string;
  colorScheme: 'dark' | 'light';
}

export const THEMES: Record<ThemeName, ThemeTokens> = {
  'midnight-dark': {
    bg: '#0E0F12',
    bgGlow: 'radial-gradient(640px 280px at 50% 0%, rgba(59, 130, 246, 0.08), transparent 70%)',
    surface: '#16181D',
    surfaceElevated: '#1C1F26',
    surfaceHover: '#22262E',
    text: '#F4F4F5',
    textMuted: '#9CA3AF',
    border: 'rgba(255, 255, 255, 0.09)',
    borderStrong: 'rgba(255, 255, 255, 0.18)',
    accent: '#F4F4F5',
    accentFg: '#0E0F12',
    focusAccent: '#0A84FF',
    success: '#30D158',
    danger: '#FF453A',
    dangerFg: '#FFFFFF',
    warning: '#FF9F0A',
    ring: '#0A84FF',
    radius: '10px',
    radiusLg: '18px',
    shadow: '0 1px 2px rgba(0, 0, 0, 0.45), 0 8px 24px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
    shadowHover: '0 4px 16px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    colorScheme: 'dark',
  },
  'minimal-light': {
    bg: '#F5F5F7',
    bgGlow: 'radial-gradient(640px 280px at 50% 0%, rgba(0, 113, 227, 0.06), transparent 70%)',
    surface: '#FFFFFF',
    surfaceElevated: '#FAFAFA',
    surfaceHover: '#F3F4F6',
    text: '#1D1D1F',
    textMuted: '#6E6E73',
    border: 'rgba(0, 0, 0, 0.08)',
    borderStrong: 'rgba(0, 0, 0, 0.16)',
    accent: '#111111',
    accentFg: '#FFFFFF',
    focusAccent: '#0071E3',
    success: '#15803D',
    danger: '#D70015',
    dangerFg: '#FFFFFF',
    warning: '#B45309',
    ring: '#0071E3',
    radius: '10px',
    radiusLg: '18px',
    shadow: '0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 24px rgba(0, 0, 0, 0.04)',
    shadowHover: '0 4px 12px rgba(0, 0, 0, 0.06), 0 12px 28px rgba(0, 0, 0, 0.05)',
    colorScheme: 'light',
  },
  paper: {
    bg: '#F7F4EE',
    bgGlow: 'radial-gradient(640px 280px at 50% 0%, rgba(180, 83, 9, 0.05), transparent 70%)',
    surface: '#FFFFFF',
    surfaceElevated: '#FAF8F5',
    surfaceHover: '#F3EFE7',
    text: '#1C1917',
    textMuted: '#78716C',
    border: 'rgba(28, 25, 23, 0.09)',
    borderStrong: 'rgba(28, 25, 23, 0.18)',
    accent: '#1C1917',
    accentFg: '#FAF8F5',
    focusAccent: '#B45309',
    success: '#15803D',
    danger: '#B91C1C',
    dangerFg: '#FFFFFF',
    warning: '#B45309',
    ring: '#B45309',
    radius: '10px',
    radiusLg: '16px',
    shadow: '0 1px 2px rgba(28, 25, 23, 0.04), 0 8px 20px rgba(28, 25, 23, 0.04)',
    shadowHover: '0 4px 14px rgba(28, 25, 23, 0.07)',
    colorScheme: 'light',
  },
};

export function resolveTheme(name?: string | null): ThemeName {
  if (name === 'minimal-light' || name === 'midnight-dark' || name === 'paper') {
    return name;
  }
  return 'midnight-dark';
}

export function getSharedCss(themeName?: string | null): string {
  const key = resolveTheme(themeName);
  const t = THEMES[key];

  return `
:root {
  color-scheme: ${t.colorScheme};
  --bg: ${t.bg};
  --bg-glow: ${t.bgGlow};
  --surface: ${t.surface};
  --surface-elevated: ${t.surfaceElevated};
  --surface-hover: ${t.surfaceHover};
  --text: ${t.text};
  --text-muted: ${t.textMuted};
  --border: ${t.border};
  --border-strong: ${t.borderStrong};
  --accent: ${t.accent};
  --accent-fg: ${t.accentFg};
  --focus-accent: ${t.focusAccent};
  --success: ${t.success};
  --danger: ${t.danger};
  --danger-fg: ${t.dangerFg};
  --warning: ${t.warning};
  --ring: ${t.ring};
  --radius: ${t.radius};
  --radius-lg: ${t.radiusLg};
  --shadow: ${t.shadow};
  --shadow-hover: ${t.shadowHover};
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; }
body {
  margin: 0;
  min-height: 100vh;
  background-color: var(--bg);
  background-image: var(--bg-glow);
  background-repeat: no-repeat;
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
}
h1, h2, h3 { letter-spacing: -0.025em; line-height: 1.25; }
a { color: inherit; }
button, input, select, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
.container { width: 100%; max-width: 880px; margin: 0 auto; padding: 36px 20px 72px; }
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow);
  padding: 22px;
}
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  min-height: 38px; padding: 8px 14px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 0.875rem; font-weight: 500; cursor: pointer; text-decoration: none;
  transition: background-color 160ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 160ms ease, transform 160ms ease, opacity 160ms ease;
}
.btn:hover { background: var(--surface-hover); border-color: var(--border-strong); }
.btn:active { transform: scale(0.985); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }
.btn-primary {
  background: var(--accent); color: var(--accent-fg); border-color: transparent; font-weight: 600;
}
.btn-primary:hover { opacity: 0.88; background: var(--accent); border-color: transparent; }
.btn-danger {
  background: transparent; color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 32%, var(--border));
}
.btn-danger:hover {
  background: color-mix(in srgb, var(--danger) 10%, transparent); border-color: var(--danger);
}
.btn-sm { min-height: 32px; padding: 5px 11px; font-size: 0.8125rem; border-radius: 8px; }
.input, .select, .textarea {
  width: 100%; min-height: 40px; padding: 8px 12px;
  border-radius: var(--radius); border: 1px solid var(--border);
  background: var(--surface-elevated); color: var(--text); font-size: 0.9375rem;
  transition: border-color 150ms ease, box-shadow 150ms ease;
}
.input:hover, .select:hover, .textarea:hover { border-color: var(--border-strong); }
.input:focus, .select:focus, .textarea:focus {
  outline: none; border-color: var(--focus-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus-accent) 18%, transparent);
}
.textarea { min-height: 96px; resize: vertical; }
.label { display: block; font-size: 0.8125rem; font-weight: 600; margin-bottom: 6px; }
.muted { color: var(--text-muted); }
.mono { font-family: var(--font-mono); }
.tnum { font-variant-numeric: tabular-nums; }
.badge {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 10px; border-radius: 9999px;
  border: 1px solid var(--border); background: var(--surface-elevated);
  font-size: 0.75rem; font-weight: 600;
}
.alert-error {
  padding: 12px 14px; border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--danger) 45%, transparent);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  color: var(--text); font-size: 0.875rem;
}
.table-wrap { width: 100%; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
th, td { text-align: left; padding: 11px 12px; border-bottom: 1px solid var(--border); }
th { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); font-weight: 600; }
.topbar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 12px; margin-bottom: 24px; padding-bottom: 16px; border-bottom: 1px solid var(--border);
}
.topbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; scroll-behavior: auto !important;
  }
}
`.trim();
}
