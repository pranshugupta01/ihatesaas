import { z } from 'zod';
import {
  sqlBool,
  sqlInt,
  sqlNullableText,
  sqlText,
} from '../scaffold/sql-escape.js';
import type {
  AdapterInput,
  EscapeAdapter,
  ScaffoldAsset,
  ThemeName,
} from './types.js';
import {
  AdapterUserCancelledError,
  fetchWithFriendlyErrors,
  promptOptionalText,
  promptRequiredText,
  sanitizeHttpUrl,
} from './utils.js';

export interface LinktreeLink {
  title: string;
  url: string;
  icon: string | null;
  position: number;
  isActive: boolean;
}

export interface LinktreeData {
  profile: {
    handle: string;
    title: string;
    bio: string;
    avatarPath: string | null;
    theme: ThemeName;
  };
  links: LinktreeLink[];
  avatarAsset?: ScaffoldAsset;
}

const NextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      account: z
        .object({
          username: z.string().optional(),
          pageTitle: z.string().nullable().optional(),
          description: z.string().nullable().optional(),
          profilePictureUrl: z.string().nullable().optional(),
        })
        .optional(),
      links: z
        .array(
          z.object({
            title: z.string().nullable().optional(),
            url: z.string().nullable().optional(),
            position: z.number().optional(),
            type: z.string().nullable().optional(),
          }),
        )
        .optional(),
      socialLinks: z
        .array(
          z.object({
            type: z.string().nullable().optional(),
            url: z.string().nullable().optional(),
          }),
        )
        .optional(),
    }),
  }),
});

export function normalizeLinktreeHandle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Please provide a Linktree handle or URL (e.g. "rahul" or "https://linktr.ee/rahul").');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    const firstSeg = parsed.pathname.split('/').filter(Boolean)[0];
    if (!firstSeg) {
      throw new Error(`Could not extract handle from Linktree URL: ${trimmed}`);
    }
    return firstSeg.replace(/^@/, '');
  }
  return trimmed.replace(/^@/, '').replace(/^linktr\.ee\//i, '').split('/')[0] ?? trimmed;
}

export function inferLinkIcon(url: string, hint?: string | null): string {
  const rawHint = (hint ?? '').toLowerCase();
  if (rawHint.includes('github')) return 'github';
  if (rawHint.includes('twitter') || rawHint.includes('x')) return 'x';
  if (rawHint.includes('youtube')) return 'youtube';
  if (rawHint.includes('linkedin')) return 'linkedin';
  if (rawHint.includes('instagram')) return 'instagram';
  if (rawHint.includes('email') || rawHint.includes('mail')) return 'mail';

  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('github.com')) return 'github';
    if (host === 'x.com' || host.includes('twitter.com')) return 'x';
    if (host.includes('youtube.com') || host === 'youtu.be') return 'youtube';
    if (host.includes('linkedin.com')) return 'linkedin';
    if (host.includes('instagram.com')) return 'instagram';
    if (host.includes('substack.com')) return 'newspaper';
  } catch {
    // ignore
  }
  return 'link';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function extractMetaContent(html: string, property: string): string | null {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`,
    'i',
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`,
    'i',
  );
  const match = html.match(re1) ?? html.match(re2);
  return match?.[1] ? decodeHtmlEntities(match[1].trim()) : null;
}

function parseFallbackHtml(
  html: string,
  handle: string,
  theme: ThemeName,
): {
  title: string;
  bio: string;
  profilePictureUrl: string | null;
  links: LinktreeLink[];
} {
  const ogTitle = extractMetaContent(html, 'og:title');
  const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
  const title = (ogTitle || titleTag || `@${handle}`).replace(/\s*\|\s*Linktree$/i, '').trim();
  const bio = extractMetaContent(html, 'og:description') ?? '';
  const profilePictureUrl = sanitizeHttpUrl(extractMetaContent(html, 'og:image'));

  const links: LinktreeLink[] = [];
  const seenUrls = new Set<string>();
  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const safeUrl = sanitizeHttpUrl(decodeHtmlEntities(match[1] ?? ''));
    if (!safeUrl) continue;
    try {
      const host = new URL(safeUrl).hostname.toLowerCase();
      if (host === 'linktr.ee' || host.endsWith('.linktr.ee')) continue;
    } catch {
      continue;
    }
    if (seenUrls.has(safeUrl)) continue;
    seenUrls.add(safeUrl);

    const innerText = decodeHtmlEntities(
      (match[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    );
    if (!innerText) continue;

    links.push({
      title: innerText,
      url: safeUrl,
      icon: inferLinkIcon(safeUrl),
      position: links.length,
      isActive: true,
    });
  }

  void theme;
  return { title, bio, profilePictureUrl, links };
}

function imageExtFromContentType(contentType: string | null, url: string): string {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('svg')) return 'svg';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  const urlMatch = url.match(/\.(png|jpe?g|webp|gif|svg)(?:\?|$)/i);
  if (urlMatch?.[1]) {
    return urlMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : urlMatch[1].toLowerCase();
  }
  return 'jpg';
}

function createDemoSvgAvatar(): Uint8Array {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
  <defs>
    <linearGradient id="av" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#27272A"/>
      <stop offset="100%" stop-color="#18181B"/>
    </linearGradient>
  </defs>
  <rect width="160" height="160" rx="80" fill="url(#av)"/>
  <text x="80" y="95" text-anchor="middle" fill="#FAFAFA" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="50" font-weight="600" letter-spacing="-1">AR</text>
</svg>\n`;
  return new TextEncoder().encode(svg);
}

export function buildLinktreeDemoData(theme: ThemeName): LinktreeData {
  return {
    profile: {
      handle: 'indiebuilder',
      title: 'Alex Rivera',
      bio: 'Building zero-bloat micro-apps on Cloudflare Workers. Escaped $79/mo of recurring SaaS.',
      avatarPath: '/avatar.svg',
      theme,
    },
    links: [
      {
        title: 'Personal Website & Writing',
        url: 'https://example.com',
        icon: 'link',
        position: 0,
        isActive: true,
      },
      {
        title: 'Open-Source Projects on GitHub',
        url: 'https://github.com/example',
        icon: 'github',
        position: 1,
        isActive: true,
      },
      {
        title: 'Book a 20-min Coffee Chat',
        url: 'https://cal.example.com/coffee',
        icon: 'link',
        position: 2,
        isActive: true,
      },
      {
        title: 'Follow on X / Twitter',
        url: 'https://x.com/example',
        icon: 'x',
        position: 3,
        isActive: true,
      },
    ],
    avatarAsset: {
      relativePath: 'public/avatar.svg',
      content: createDemoSvgAvatar(),
    },
  };
}

export async function parseLinktreeHtml(
  html: string,
  handle: string,
  theme: ThemeName,
  onWarn?: (msg: string) => void,
): Promise<{
  title: string;
  bio: string;
  profilePictureUrl: string | null;
  links: LinktreeLink[];
}> {
  const nextDataMatch = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  );

  if (nextDataMatch?.[1]) {
    try {
      const json = JSON.parse(nextDataMatch[1]);
      const parsed = NextDataSchema.safeParse(json);
      if (parsed.success) {
        const pageProps = parsed.data.props.pageProps;
        const account = pageProps.account ?? {};
        const links: LinktreeLink[] = [];
        const seen = new Set<string>();

        const rawLinks = [...(pageProps.links ?? [])].sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0),
        );

        for (const item of rawLinks) {
          const safeUrl = sanitizeHttpUrl(item.url);
          if (!safeUrl) continue;
          const title = (item.title ?? '').trim() || safeUrl;
          seen.add(safeUrl);
          links.push({
            title,
            url: safeUrl,
            icon: inferLinkIcon(safeUrl, item.type),
            position: links.length,
            isActive: true,
          });
        }

        for (const social of pageProps.socialLinks ?? []) {
          const safeUrl = sanitizeHttpUrl(social.url);
          if (!safeUrl || seen.has(safeUrl)) continue;
          seen.add(safeUrl);
          const label = (social.type ?? 'Social').replace(/_/g, ' ');
          links.push({
            title: label.charAt(0).toUpperCase() + label.slice(1).toLowerCase(),
            url: safeUrl,
            icon: inferLinkIcon(safeUrl, social.type),
            position: links.length,
            isActive: true,
          });
        }

        return {
          title: account.pageTitle?.trim() || `@${account.username ?? handle}`,
          bio: account.description?.trim() ?? '',
          profilePictureUrl: sanitizeHttpUrl(account.profilePictureUrl),
          links,
        };
      }
    } catch {
      // fall through to fallback HTML parser
    }
  }

  onWarn?.(
    'Could not parse Linktree __NEXT_DATA__ payload; used fallback HTML/OpenGraph parser. Review extracted links before deploying.',
  );
  return parseFallbackHtml(html, handle, theme);
}

export function buildLinktreeFreshData(input: {
  theme: ThemeName;
  title?: string;
  handle?: string;
  bio?: string;
  firstLinkTitle?: string;
  firstLinkUrl?: string;
}): LinktreeData {
  const cleanHandle = (input.handle ?? 'me').replace(/^@+/, '').trim() || 'me';
  const cleanTitle = input.title?.trim() || 'My Links';
  const safeUrl = input.firstLinkUrl ? sanitizeHttpUrl(input.firstLinkUrl) : null;
  const links: LinktreeLink[] =
    safeUrl && (input.firstLinkTitle?.trim() || safeUrl)
      ? [
          {
            title: input.firstLinkTitle?.trim() || 'Website',
            url: safeUrl,
            icon: 'globe',
            position: 0,
            isActive: true,
          },
        ]
      : [];

  return {
    profile: {
      handle: cleanHandle,
      title: cleanTitle,
      bio: input.bio?.trim() ?? '',
      avatarPath: null,
      theme: input.theme,
    },
    links,
  };
}

export const linktreeAdapter: EscapeAdapter<LinktreeData> = {
  id: 'linktree',
  displayName: 'Linktree',
  defaultMonthlyCostUsd: 9,

  async extract(input: AdapterInput): Promise<LinktreeData> {
    if (input.demo) {
      return buildLinktreeDemoData(input.theme);
    }

    if (input.fresh) {
      const title = await promptRequiredText({
        message: 'Display name for your links page',
        placeholder: 'Your Name',
        defaultValue: 'My Links',
      });
      const handle = await promptOptionalText({
        message: 'Short @handle (press Enter for "me")',
        placeholder: 'yourhandle',
        defaultValue: 'me',
      });
      const bio = await promptOptionalText({
        message: 'Short bio (optional, press Enter to skip)',
        placeholder: 'Designer & builder',
      });
      const firstUrlRaw = await promptOptionalText({
        message: 'First link URL (optional, press Enter to skip and add later in admin)',
        placeholder: 'https://yourdomain.com',
      });
      let firstTitle: string | undefined;
      let firstUrl: string | undefined;
      if (firstUrlRaw) {
        const safe = sanitizeHttpUrl(firstUrlRaw);
        if (!safe) {
          input.onWarn?.(`Skipped invalid URL "${firstUrlRaw}"; you can add links later in admin.`);
        } else {
          firstUrl = safe;
          firstTitle = await promptOptionalText({
            message: 'Title for your first link',
            placeholder: 'Personal Website',
            defaultValue: 'Website',
          });
        }
      }
      return buildLinktreeFreshData({
        theme: input.theme,
        title,
        handle,
        bio,
        firstLinkTitle: firstTitle,
        firstLinkUrl: firstUrl,
      });
    }

    const rawHandle =
      input.handleOrUrl ??
      (await promptRequiredText({
        message: 'Enter your Linktree handle or public URL',
        placeholder: 'https://linktr.ee/yourname',
      }));

    const handle = normalizeLinktreeHandle(rawHandle);
    const pageUrl = `https://linktr.ee/${encodeURIComponent(handle)}`;
    const res = await fetchWithFriendlyErrors(
      pageUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
        },
      },
      {
        service: 'Linktree',
        tokenHint: `Verify that https://linktr.ee/${handle} is public and reachable.`,
        fallbackHint: '--demo to preview with sample data',
      },
    );

    const html = await res.text();
    const extracted = await parseLinktreeHtml(
      html,
      handle,
      input.theme,
      input.onWarn,
    );

    let avatarAsset: ScaffoldAsset | undefined;
    let avatarPath: string | null = null;
    if (extracted.profilePictureUrl) {
      try {
        const imgRes = await fetch(extracted.profilePictureUrl, {
          signal: AbortSignal.timeout(10000),
        });
        if (imgRes.ok) {
          const buf = new Uint8Array(await imgRes.arrayBuffer());
          const ext = imageExtFromContentType(
            imgRes.headers.get('content-type'),
            extracted.profilePictureUrl,
          );
          avatarPath = `/avatar.${ext}`;
          avatarAsset = {
            relativePath: `public/avatar.${ext}`,
            content: buf,
          };
        } else {
          input.onWarn?.(
            `Could not download profile avatar (HTTP ${imgRes.status}); continuing without avatar.`,
          );
        }
      } catch {
        input.onWarn?.('Could not download profile avatar; continuing without avatar.');
      }
    }

    return {
      profile: {
        handle,
        title: extracted.title,
        bio: extracted.bio,
        avatarPath,
        theme: input.theme,
      },
      links: extracted.links,
      avatarAsset,
    };
  },

  getAssets(data: LinktreeData): ScaffoldAsset[] {
    return data.avatarAsset ? [data.avatarAsset] : [];
  },

  summarize(data: LinktreeData): string {
    const avatarPart = data.avatarAsset ? ' and local avatar' : '';
    return `Extracted ${data.links.length} links, profile bio${avatarPart} for @${data.profile.handle}`;
  },

  toSeedSql(data: LinktreeData): string {
    const statements: string[] = [
      `INSERT OR REPLACE INTO profile (id, handle, title, bio, avatar_path, theme) VALUES (1, ${sqlText(data.profile.handle)}, ${sqlText(data.profile.title)}, ${sqlText(data.profile.bio)}, ${sqlNullableText(data.profile.avatarPath)}, ${sqlText(data.profile.theme)});`,
    ];

    for (const link of data.links) {
      statements.push(
        `INSERT INTO links (title, url, icon, position, is_active, clicks) VALUES (${sqlText(link.title)}, ${sqlText(link.url)}, ${sqlNullableText(link.icon)}, ${sqlInt(link.position)}, ${sqlBool(link.isActive)}, 0);`,
      );
    }

    return statements.join('\n');
  },
};
