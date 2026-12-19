import { z } from 'zod';
import {
  sqlInt,
  sqlNullableText,
  sqlText,
} from '../scaffold/sql-escape.js';
import type { AdapterInput, EscapeAdapter } from './types.js';
import {
  fetchWithFriendlyErrors,
  parseCsvFile,
  promptOptionalText,
  promptPasswordToken,
  sanitizeHttpUrl,
  slugify,
} from './utils.js';

export interface BitlyLinkRecord {
  slug: string;
  longUrl: string;
  title: string | null;
  createdAt: string;
}

export interface BitlyData {
  links: BitlyLinkRecord[];
  customDomains: string[];
}

const GroupsSchema = z.object({
  groups: z.array(
    z.object({
      guid: z.string(),
      is_active: z.boolean().optional(),
    }),
  ),
});

const BitlinksPageSchema = z.object({
  links: z.array(
    z.object({
      id: z.string(),
      long_url: z.string().optional(),
      title: z.string().nullable().optional(),
      created_at: z.string().optional(),
      custom_bitlinks: z.array(z.string()).optional(),
    }),
  ),
  pagination: z
    .object({
      next: z.string().optional(),
    })
    .optional(),
});

const RESERVED_SLUGS = new Set(['admin', 'api', 'favicon.ico', 'robots.txt']);

export function extractSlugFromBitlink(raw: string): string {
  const withoutScheme = raw.trim().replace(/^https?:\/\//i, '');
  const slashIdx = withoutScheme.indexOf('/');
  const backHalf =
    slashIdx >= 0 ? withoutScheme.slice(slashIdx + 1) : withoutScheme;
  const cleaned = backHalf.replace(/^\/+|\/+$/g, '').split('/')[0] ?? '';
  return cleaned || 'link';
}

function allocateUniqueSlug(
  rawSlug: string,
  used: Set<string>,
  onWarn?: (msg: string) => void,
): string {
  let base = rawSlug.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^-+|-+$/g, '');
  if (!base) base = 'link';
  if (RESERVED_SLUGS.has(base.toLowerCase())) {
    onWarn?.(`Slug "${base}" conflicts with reserved route; renamed to "${base}-link".`);
    base = `${base}-link`;
  }
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${n++}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildBitlyDemoData(): BitlyData {
  const now = '2026-12-01T12:00:00.000Z';
  return {
    customDomains: ['go.example.com'],
    links: [
      {
        slug: 'gh',
        longUrl: 'https://github.com/example/ihatesaas',
        title: 'GitHub Repo',
        createdAt: now,
      },
      {
        slug: 'docs',
        longUrl: 'https://developers.cloudflare.com/workers/',
        title: 'Cloudflare Workers Docs',
        createdAt: now,
      },
      {
        slug: 'launch',
        longUrl: 'https://example.com/blog/ditching-saas',
        title: 'Launch Blog Post',
        createdAt: now,
      },
    ],
  };
}

export async function extractBitlyFromCsv(
  filePath: string,
  onWarn?: (msg: string) => void,
): Promise<BitlyData> {
  const rows = await parseCsvFile(filePath);
  if (rows.length === 0) {
    throw new Error(`Bitly CSV file "${filePath}" contains no rows.`);
  }

  const used = new Set<string>();
  const links: BitlyLinkRecord[] = [];
  const customDomains = new Set<string>();

  const getField = (row: Record<string, string>, aliases: string[]): string => {
    const normalized = new Map<string, string>();
    for (const [k, v] of Object.entries(row)) {
      normalized.set(k.trim().toLowerCase(), v);
    }
    for (const alias of aliases) {
      const val = normalized.get(alias.toLowerCase());
      if (val && val.trim().length > 0) return val.trim();
    }
    return '';
  };

  for (const row of rows) {
    const rawLong = getField(row, [
      'long_url',
      'long url',
      'url',
      'destination',
      'destination url',
      'destination_url',
      'target url',
      'target_url',
      'original url',
      'original_url',
    ]);
    const safeUrl = sanitizeHttpUrl(rawLong);
    if (!safeUrl) {
      onWarn?.(`Skipped Bitly row with invalid destination URL: "${rawLong}"`);
      continue;
    }

    const rawShort = getField(row, [
      'slug',
      'back_half',
      'back-half',
      'custom_bitlink',
      'custom bitlink',
      'bitlink',
      'short_url',
      'short url',
      'short_link',
      'short link',
    ]);
    if (rawShort.includes('.') && !rawShort.includes('bit.ly')) {
      const host = rawShort.replace(/^https?:\/\//i, '').split('/')[0];
      if (host) customDomains.add(host);
    }

    const rowTitle = getField(row, ['title', 'name', 'label']);
    const candidateSlug = rawShort
      ? extractSlugFromBitlink(rawShort)
      : slugify(rowTitle || 'link', 'link');
    const slug = allocateUniqueSlug(candidateSlug, used, onWarn);

    links.push({
      slug,
      longUrl: safeUrl,
      title: rowTitle || null,
      createdAt: getField(row, ['created_at', 'created at', 'date']) || new Date().toISOString(),
    });
  }

  if (links.length === 0) {
    const columns = Object.keys(rows[0]!).join(', ');
    throw new Error(
      `No valid Bitly links found in "${filePath}". Detected columns: [${columns}]. Include a destination URL column (e.g. "long_url" or "Destination URL") and an optional short link column (e.g. "bitlink" or "Short link").`,
    );
  }

  return { links, customDomains: [...customDomains] };
}

export function buildBitlyFreshData(input?: {
  longUrl?: string;
  slug?: string;
  title?: string;
}): BitlyData {
  const safeUrl = input?.longUrl ? sanitizeHttpUrl(input.longUrl) : null;
  if (!safeUrl) {
    return { links: [], customDomains: [] };
  }
  return {
    links: [
      {
        slug: slugify(input?.slug || 'home', 'home'),
        longUrl: safeUrl,
        title: input?.title?.trim() || null,
        createdAt: new Date().toISOString(),
      },
    ],
    customDomains: [],
  };
}

export const bitlyAdapter: EscapeAdapter<BitlyData> = {
  id: 'bitly',
  displayName: 'Bitly',
  defaultMonthlyCostUsd: 10,

  async extract(input: AdapterInput): Promise<BitlyData> {
    if (input.demo) {
      return buildBitlyDemoData();
    }

    if (input.fresh) {
      const rawUrl = await promptOptionalText({
        message: 'First URL to shorten (optional, press Enter to start empty)',
        placeholder: 'https://yourdomain.com',
      });
      let slug: string | undefined;
      if (rawUrl) {
        if (!sanitizeHttpUrl(rawUrl)) {
          input.onWarn?.(`Skipped invalid URL "${rawUrl}"; add links later in admin.`);
          return buildBitlyFreshData();
        }
        slug = await promptOptionalText({
          message: 'Short slug (e.g. "home")',
          placeholder: 'home',
          defaultValue: 'home',
        });
      }
      return buildBitlyFreshData({ longUrl: rawUrl, slug });
    }

    if (input.filePath) {
      const data = await extractBitlyFromCsv(input.filePath, input.onWarn);
      emitDnsGuidance(data.customDomains, input.onInfo);
      return data;
    }

    const token =
      input.token ??
      (await promptPasswordToken({
        message: 'Enter your Bitly Generic Access Token',
      }));

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    const fetchCtx = {
      service: 'Bitly',
      tokenHint: 'Generate an Access Token under Bitly Settings -> Developer settings -> API.',
      fallbackHint: '--csv <bitly-export.csv> or --demo',
    };

    const groupsRes = await fetchWithFriendlyErrors(
      'https://api-ssl.bitly.com/v4/groups',
      { headers },
      fetchCtx,
    );
    const groupsData = GroupsSchema.parse(await groupsRes.json());
    const activeGroup =
      groupsData.groups.find((g) => g.is_active) ?? groupsData.groups[0];
    if (!activeGroup) {
      throw new Error('No Bitly groups found for this token.');
    }

    const used = new Set<string>();
    const links: BitlyLinkRecord[] = [];
    const customDomains = new Set<string>();

    let nextUrl: string | null =
      `https://api-ssl.bitly.com/v4/groups/${encodeURIComponent(activeGroup.guid)}/bitlinks?size=100`;

    for (let page = 0; page < 50 && nextUrl; page++) {
      const pageRes = await fetchWithFriendlyErrors(nextUrl, { headers }, fetchCtx);
      const parsed = BitlinksPageSchema.parse(await pageRes.json());

      for (const item of parsed.links) {
        const safeUrl = sanitizeHttpUrl(item.long_url);
        if (!safeUrl) {
          input.onWarn?.(`Skipped bitlink "${item.id}" with unsafe or empty destination.`);
          continue;
        }

        const primaryBitlink = item.custom_bitlinks?.[0] || item.id;
        const domain = primaryBitlink.replace(/^https?:\/\//i, '').split('/')[0];
        if (domain && domain.toLowerCase() !== 'bit.ly') {
          customDomains.add(domain);
        }

        const slug = allocateUniqueSlug(
          extractSlugFromBitlink(primaryBitlink),
          used,
          input.onWarn,
        );

        links.push({
          slug,
          longUrl: safeUrl,
          title: item.title ?? null,
          createdAt: item.created_at ?? new Date().toISOString(),
        });
      }

      const rawNext = parsed.pagination?.next;
      nextUrl = rawNext && rawNext.startsWith('https://') ? rawNext : null;
    }

    const result: BitlyData = { links, customDomains: [...customDomains] };
    emitDnsGuidance(result.customDomains, input.onInfo);
    return result;
  },

  summarize(data: BitlyData): string {
    return `Extracted ${data.links.length} short link(s)`;
  },

  toSeedSql(data: BitlyData): string {
    return data.links
      .map(
        (link) =>
          `INSERT OR REPLACE INTO short_links (slug, long_url, title, clicks, created_at) VALUES (${sqlText(link.slug)}, ${sqlText(link.longUrl)}, ${sqlNullableText(link.title)}, ${sqlInt(0)}, ${sqlText(link.createdAt)});`,
      )
      .join('\n');
  },
};

function emitDnsGuidance(
  customDomains: string[],
  onInfo?: (msg: string) => void,
): void {
  if (!onInfo) return;
  if (customDomains.length > 0) {
    onInfo(
      `DNS tip: Attach your custom domain (${customDomains.join(', ')}) as a Cloudflare Worker Custom Domain to preserve 100% of existing links.`,
    );
  } else {
    onInfo(
      'DNS tip: bit.ly/* links remain on bit.ly, while all slugs and destinations are preserved on your new *.workers.dev or custom domain.',
    );
  }
}
