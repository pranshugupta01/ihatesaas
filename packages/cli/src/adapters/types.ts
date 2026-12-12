export const TARGET_IDS = [
  'linktree',
  'typeform',
  'bitly',
  'uptimerobot',
  'calendly',
] as const;

export type TargetId = (typeof TARGET_IDS)[number];

export const THEME_NAMES = [
  'minimal-light',
  'midnight-dark',
  'paper',
] as const;

export type ThemeName = (typeof THEME_NAMES)[number];

export interface TargetMetadata {
  id: TargetId;
  displayName: string;
  defaultWorkerName: string;
  defaultMonthlyCostUsd: number;
  typicalPriceRange: string;
  extractionMethod: string;
  quickStart: string;
  subdomainHint: string;
}

export const TARGETS: Record<TargetId, TargetMetadata> = {
  linktree: {
    id: 'linktree',
    displayName: 'Linktree',
    defaultWorkerName: 'links',
    defaultMonthlyCostUsd: 9,
    typicalPriceRange: '$7–$35/mo',
    extractionMethod: 'Public linktr.ee/<handle> parser (no login)',
    quickStart: 'npx ihatesaas linktree',
    subdomainHint: 'links.yourdomain.com',
  },
  typeform: {
    id: 'typeform',
    displayName: 'Typeform',
    defaultWorkerName: 'forms',
    defaultMonthlyCostUsd: 39,
    typicalPriceRange: '$39–$79/mo',
    extractionMethod: 'Typeform API (Personal Access Token) or .csv',
    quickStart: 'npx ihatesaas typeform',
    subdomainHint: 'forms.yourdomain.com',
  },
  bitly: {
    id: 'bitly',
    displayName: 'Bitly',
    defaultWorkerName: 'go',
    defaultMonthlyCostUsd: 10,
    typicalPriceRange: '$10–$35/mo',
    extractionMethod: 'Bitly v4 API (Access Token) or .csv',
    quickStart: 'npx ihatesaas bitly',
    subdomainHint: 'go.yourdomain.com',
  },
  uptimerobot: {
    id: 'uptimerobot',
    displayName: 'UptimeRobot',
    defaultWorkerName: 'status',
    defaultMonthlyCostUsd: 9,
    typicalPriceRange: '$9–$35/mo',
    extractionMethod: 'UptimeRobot API (Read-Only Key) or .json/.csv',
    quickStart: 'npx ihatesaas uptimerobot',
    subdomainHint: 'status.yourdomain.com',
  },
  calendly: {
    id: 'calendly',
    displayName: 'Calendly',
    defaultWorkerName: 'cal',
    defaultMonthlyCostUsd: 12,
    typicalPriceRange: '$10–$12/mo',
    extractionMethod: 'Calendly v2 API (Personal Access Token) or .csv',
    quickStart: 'npx ihatesaas calendly',
    subdomainHint: 'cal.yourdomain.com',
  },
};

export interface ScaffoldAsset {
  /** Path relative to the scaffolded project root (e.g. "public/avatar.png"). */
  relativePath: string;
  content: Uint8Array;
}

export interface AdapterInput {
  demo?: boolean;
  fresh?: boolean;
  filePath?: string;
  token?: string;
  handleOrUrl?: string;
  icalUrl?: string;
  theme: ThemeName;
  outDir: string;
  selectItems?: <T extends { id: string; label: string }>(
    items: T[],
    prompt: string,
  ) => Promise<T[]>;
  onWarn?: (message: string) => void;
  onInfo?: (message: string) => void;
}

export interface EscapeAdapter<TData = unknown> {
  id: TargetId;
  displayName: string;
  defaultMonthlyCostUsd: number;
  extract(input: AdapterInput): Promise<TData>;
  toSeedSql(data: TData): string;
  getAssets?(data: TData): ScaffoldAsset[];
  summarize?(data: TData): string;
}

export function isTargetId(value: string): value is TargetId {
  return (TARGET_IDS as readonly string[]).includes(value);
}

export function isThemeName(value: string): value is ThemeName {
  return (THEME_NAMES as readonly string[]).includes(value);
}
