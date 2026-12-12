import { readFile } from 'node:fs/promises';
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
} from './utils.js';

export const MAX_WORKERS_FREE_MONITORS = 40;

export interface UptimeMonitorRecord {
  name: string;
  url: string;
  expectedStatus: number;
  keyword: string | null;
}

export interface UptimeRobotData {
  monitors: UptimeMonitorRecord[];
  truncatedCount: number;
}

const V2ResponseSchema = z.object({
  stat: z.string(),
  error: z.object({ message: z.string().optional() }).optional(),
  monitors: z
    .array(
      z.object({
        friendly_name: z.string(),
        url: z.string(),
        type: z.number().optional(),
        keyword_value: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

const V3ResponseSchema = z.object({
  data: z.array(
    z.object({
      friendlyName: z.string().optional(),
      friendly_name: z.string().optional(),
      name: z.string().optional(),
      url: z.string(),
      keywordValue: z.string().nullable().optional(),
    }),
  ),
});

const LocalJsonItemSchema = z.object({
  name: z.string().optional(),
  friendly_name: z.string().optional(),
  url: z.string(),
  expected_status: z.number().optional(),
  expectedStatus: z.number().optional(),
  keyword: z.string().nullable().optional(),
  keyword_value: z.string().nullable().optional(),
});

function enforceMonitorCap(
  monitors: UptimeMonitorRecord[],
  onWarn?: (msg: string) => void,
): UptimeRobotData {
  if (monitors.length <= MAX_WORKERS_FREE_MONITORS) {
    return { monitors, truncatedCount: 0 };
  }
  const truncatedCount = monitors.length - MAX_WORKERS_FREE_MONITORS;
  onWarn?.(
    `Found ${monitors.length} monitors, capped at ${MAX_WORKERS_FREE_MONITORS} to stay within Cloudflare Workers Free 50-subrequest/invocation limit (${truncatedCount} omitted).`,
  );
  return {
    monitors: monitors.slice(0, MAX_WORKERS_FREE_MONITORS),
    truncatedCount,
  };
}

export function buildUptimeRobotDemoData(): UptimeRobotData {
  return {
    truncatedCount: 0,
    monitors: [
      {
        name: 'Marketing Site',
        url: 'https://example.com',
        expectedStatus: 200,
        keyword: null,
      },
      {
        name: 'API Healthcheck',
        url: 'https://httpbin.org/status/200',
        expectedStatus: 200,
        keyword: null,
      },
      {
        name: 'Cloudflare Status',
        url: 'https://www.cloudflarestatus.com',
        expectedStatus: 200,
        keyword: 'Cloudflare',
      },
    ],
  };
}

export async function extractUptimeRobotFromFile(
  filePath: string,
  onWarn?: (msg: string) => void,
): Promise<UptimeRobotData> {
  if (filePath.toLowerCase().endsWith('.json')) {
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    const rawItems = Array.isArray(raw)
      ? raw
      : z
          .object({ monitors: z.array(z.unknown()) })
          .parse(raw).monitors;

    const monitors: UptimeMonitorRecord[] = [];
    for (const item of rawItems) {
      const parsed = LocalJsonItemSchema.parse(item);
      const safeUrl = sanitizeHttpUrl(parsed.url);
      if (!safeUrl) {
        onWarn?.(`Skipped monitor with invalid URL: "${parsed.url}"`);
        continue;
      }
      monitors.push({
        name: parsed.name || parsed.friendly_name || safeUrl,
        url: safeUrl,
        expectedStatus: parsed.expected_status ?? parsed.expectedStatus ?? 200,
        keyword: (parsed.keyword ?? parsed.keyword_value ?? null) || null,
      });
    }
    return enforceMonitorCap(monitors, onWarn);
  }

  const rows = await parseCsvFile(filePath);
  const monitors: UptimeMonitorRecord[] = [];
  for (const row of rows) {
    const safeUrl = sanitizeHttpUrl(row.url || row.URL);
    if (!safeUrl) {
      onWarn?.(`Skipped CSV monitor row with invalid URL: "${row.url ?? ''}"`);
      continue;
    }
    const statusNum = Number(row.expected_status || '200');
    monitors.push({
      name: row.name || row.friendly_name || safeUrl,
      url: safeUrl,
      expectedStatus: Number.isFinite(statusNum) && statusNum >= 100 ? statusNum : 200,
      keyword: (row.keyword || row.keyword_value || '').trim() || null,
    });
  }
  return enforceMonitorCap(monitors, onWarn);
}

export function buildUptimeRobotFreshData(input?: {
  name?: string;
  url?: string;
}): UptimeRobotData {
  const safeUrl = input?.url ? sanitizeHttpUrl(input.url) : null;
  if (!safeUrl) {
    return { monitors: [], truncatedCount: 0 };
  }
  return {
    monitors: [
      {
        name: input?.name?.trim() || 'Main Site',
        url: safeUrl,
        expectedStatus: 200,
        keyword: null,
      },
    ],
    truncatedCount: 0,
  };
}

export const uptimerobotAdapter: EscapeAdapter<UptimeRobotData> = {
  id: 'uptimerobot',
  displayName: 'UptimeRobot',
  defaultMonthlyCostUsd: 9,

  async extract(input: AdapterInput): Promise<UptimeRobotData> {
    if (input.demo) {
      return buildUptimeRobotDemoData();
    }

    if (input.fresh) {
      const rawUrl = await promptOptionalText({
        message: 'First website URL to monitor (optional, press Enter to add later)',
        placeholder: 'https://yourdomain.com',
      });
      if (!rawUrl) {
        return buildUptimeRobotFreshData();
      }
      const safeUrl = sanitizeHttpUrl(rawUrl);
      if (!safeUrl) {
        input.onWarn?.(`Skipped invalid URL "${rawUrl}"; add monitors later in admin.`);
        return buildUptimeRobotFreshData();
      }
      const name = await promptOptionalText({
        message: 'Monitor label',
        placeholder: 'Main Site',
        defaultValue: 'Main Site',
      });
      return buildUptimeRobotFreshData({ name, url: safeUrl });
    }

    if (input.filePath) {
      return extractUptimeRobotFromFile(input.filePath, input.onWarn);
    }

    const apiKey =
      input.token ??
      (await promptPasswordToken({
        message: 'Enter your UptimeRobot Read-Only API Key (or v3 token)',
      }));

    const fetchCtx = {
      service: 'UptimeRobot',
      tokenHint:
        'Copy your Read-Only API Key from UptimeRobot Integrations & API.',
      fallbackHint: '--file <monitors.json|monitors.csv> or --demo',
    };

    const monitors: UptimeMonitorRecord[] = [];

    if (apiKey.startsWith('eyJ')) {
      const v3Res = await fetchWithFriendlyErrors(
        'https://api.uptimerobot.com/v3/monitors',
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
        },
        fetchCtx,
      );
      const parsed = V3ResponseSchema.parse(await v3Res.json());
      for (const m of parsed.data) {
        const safeUrl = sanitizeHttpUrl(m.url);
        if (!safeUrl) continue;
        monitors.push({
          name: m.friendlyName || m.friendly_name || m.name || safeUrl,
          url: safeUrl,
          expectedStatus: 200,
          keyword: m.keywordValue?.trim() || null,
        });
      }
      return enforceMonitorCap(monitors, input.onWarn);
    }

    const body = new URLSearchParams({
      api_key: apiKey,
      format: 'json',
      logs: '0',
    });
    const v2Res = await fetchWithFriendlyErrors(
      'https://api.uptimerobot.com/v2/getMonitors',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetchCtx,
    );

    const parsed = V2ResponseSchema.parse(await v2Res.json());
    if (parsed.stat !== 'ok') {
      throw new Error(
        `UptimeRobot API error: ${parsed.error?.message ?? 'invalid API key'}. ${fetchCtx.tokenHint}`,
      );
    }

    for (const m of parsed.monitors ?? []) {
      // UptimeRobot types 1=HTTP(s), 2=Keyword; skip port/ping/heartbeat non-HTTP monitors
      if (m.type !== undefined && m.type !== 1 && m.type !== 2) {
        input.onWarn?.(
          `Skipped non-HTTP monitor "${m.friendly_name}" (type ${m.type}); Cloudflare Workers Cron checks HTTP/HTTPS endpoints.`,
        );
        continue;
      }
      const safeUrl = sanitizeHttpUrl(m.url);
      if (!safeUrl) {
        input.onWarn?.(`Skipped monitor "${m.friendly_name}" with invalid URL "${m.url}".`);
        continue;
      }
      monitors.push({
        name: m.friendly_name,
        url: safeUrl,
        expectedStatus: 200,
        keyword: m.keyword_value?.trim() || null,
      });
    }

    return enforceMonitorCap(monitors, input.onWarn);
  },

  summarize(data: UptimeRobotData): string {
    return `Extracted ${data.monitors.length} HTTP/HTTPS monitor(s)`;
  },

  toSeedSql(data: UptimeRobotData): string {
    return data.monitors
      .map(
        (m) =>
          `INSERT INTO monitors (name, url, expected_status, keyword) VALUES (${sqlText(m.name)}, ${sqlText(m.url)}, ${sqlInt(m.expectedStatus)}, ${sqlNullableText(m.keyword)});`,
      )
      .join('\n');
  },
};
