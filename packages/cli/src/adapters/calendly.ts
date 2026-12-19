import { isCancel, select, text } from '@clack/prompts';
import { z } from 'zod';
import {
  sqlBool,
  sqlInt,
  sqlNullableText,
  sqlText,
} from '../scaffold/sql-escape.js';
import type { AdapterInput, EscapeAdapter, ThemeName } from './types.js';
import {
  AdapterUserCancelledError,
  fetchWithFriendlyErrors,
  isLikelyPlaceholderUrl,
  parseCsvFile,
  promptOptionalText,
  promptPasswordToken,
  sanitizeHttpUrl,
  slugify,
} from './utils.js';

const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: 'Asia/Kolkata', label: 'India (IST · UTC+5:30)' },
  { value: 'UTC', label: 'UTC (GMT+0)' },
  { value: 'America/New_York', label: 'US Eastern (New York)' },
  { value: 'America/Chicago', label: 'US Central (Chicago)' },
  { value: 'America/Denver', label: 'US Mountain (Denver)' },
  { value: 'America/Los_Angeles', label: 'US Pacific (Los Angeles)' },
  { value: 'America/Toronto', label: 'Canada Eastern (Toronto)' },
  { value: 'America/Sao_Paulo', label: 'Brazil (São Paulo)' },
  { value: 'Europe/London', label: 'UK (London)' },
  { value: 'Europe/Berlin', label: 'Central Europe (Berlin)' },
  { value: 'Asia/Dubai', label: 'Dubai (GST · UTC+4)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT · UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Japan (JST · UTC+9)' },
  { value: 'Australia/Sydney', label: 'Australia (Sydney)' },
];

function isValidTimeZone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function normalizeTimeZone(raw: string | undefined, fallback = 'UTC'): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return fallback;
  if (trimmed === 'Asia/Calcutta') return 'Asia/Kolkata';
  return isValidTimeZone(trimmed) ? trimmed : fallback;
}

export interface CalendlyEventTypeRecord {
  slug: string;
  name: string;
  durationMin: number;
  description: string | null;
  meetingUrl: string | null;
  isActive: boolean;
}

export interface CalendlyAvailabilityRule {
  dayOfWeek: number; // 0 = Sunday ... 6 = Saturday
  startTime: string; // HH:MM
  endTime: string; // HH:MM
}

export interface CalendlyBookingRecord {
  id: string;
  eventSlug: string;
  guestName: string;
  guestEmail: string;
  notes: string | null;
  startUtc: string;
  endUtc: string;
  status: string;
}

export interface CalendlyData {
  host: {
    name: string;
    timezone: string;
    meetingUrl: string | null;
    theme: ThemeName;
  };
  eventTypes: CalendlyEventTypeRecord[];
  availabilityRules: CalendlyAvailabilityRule[];
  bookings: CalendlyBookingRecord[];
  icalUrl?: string;
}

const WDAY_MAP: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const MeSchema = z.object({
  resource: z.object({
    uri: z.string(),
    name: z.string(),
    slug: z.string().optional(),
    timezone: z.string().default('UTC'),
  }),
});

const EventTypesSchema = z.object({
  collection: z.array(
    z.object({
      uri: z.string(),
      name: z.string(),
      slug: z.string().optional(),
      duration: z.number(),
      description_plain: z.string().nullable().optional(),
      active: z.boolean().optional(),
      locations: z
        .array(
          z.object({
            kind: z.string().optional(),
            location: z.string().nullable().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

const AvailabilitySchema = z.object({
  collection: z.array(
    z.object({
      default: z.boolean().optional(),
      timezone: z.string().optional(),
      rules: z.array(
        z.object({
          type: z.string(),
          wday: z.string().optional(),
          intervals: z
            .array(
              z.object({
                from: z.string(),
                to: z.string(),
              }),
            )
            .optional(),
        }),
      ),
    }),
  ),
});

const ScheduledEventsSchema = z.object({
  collection: z.array(
    z.object({
      uri: z.string(),
      name: z.string().optional(),
      start_time: z.string(),
      end_time: z.string(),
      event_type: z.string().optional(),
      status: z.string().optional(),
    }),
  ),
});

const InviteesSchema = z.object({
  collection: z.array(
    z.object({
      uri: z.string().optional(),
      name: z.string(),
      email: z.string(),
      questions_and_answers: z
        .array(
          z.object({
            question: z.string().optional(),
            answer: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

function defaultWeekdayRules(): CalendlyAvailabilityRule[] {
  return [1, 2, 3, 4, 5].map((dayOfWeek) => ({
    dayOfWeek,
    startTime: '09:00',
    endTime: '17:00',
  }));
}

export function buildCalendlyDemoData(
  theme: ThemeName,
  icalUrl?: string,
): CalendlyData {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  tomorrow.setUTCHours(15, 0, 0, 0);
  const tomorrowEnd = new Date(tomorrow.getTime() + 30 * 60 * 1000);

  return {
    host: {
      name: 'Alex Rivera',
      timezone: 'America/New_York',
      meetingUrl: 'https://meet.jit.si/ihatesaas-alex-room',
      theme,
    },
    eventTypes: [
      {
        slug: 'quick-chat',
        name: '15-Min Intro Chat',
        durationMin: 15,
        description: 'Quick intro call or product walkthrough.',
        meetingUrl: 'https://meet.jit.si/ihatesaas-alex-15m',
        isActive: true,
      },
      {
        slug: 'deep-dive',
        name: '30-Min Architecture Review',
        durationMin: 30,
        description: 'Focused 1-on-1 pairing or technical consultation.',
        meetingUrl: 'https://meet.jit.si/ihatesaas-alex-30m',
        isActive: true,
      },
    ],
    availabilityRules: defaultWeekdayRules(),
    bookings: [
      {
        id: 'bk_demo_1',
        eventSlug: 'deep-dive',
        guestName: 'Jordan Patel',
        guestEmail: 'jordan@example.com',
        notes: 'Migrating from Calendly to Cloudflare Workers',
        startUtc: tomorrow.toISOString(),
        endUtc: tomorrowEnd.toISOString(),
        status: 'confirmed',
      },
    ],
    icalUrl,
  };
}

export async function extractCalendlyFromCsv(
  filePath: string,
  theme: ThemeName,
  icalUrl?: string,
  onInfo?: (msg: string) => void,
): Promise<CalendlyData> {
  const rows = await parseCsvFile(filePath);
  if (rows.length === 0) {
    throw new Error(`Calendly CSV file "${filePath}" contains no rows.`);
  }

  const eventMap = new Map<string, CalendlyEventTypeRecord>();
  const bookings: CalendlyBookingRecord[] = [];
  let skippedCanceled = 0;
  let timezone = 'UTC';

  rows.forEach((row, idx) => {
    const eventName =
      row['Event Type Name'] || row.event_type || row.Event || '30-Min Meeting';
    const slug = slugify(eventName, 'meeting');
    const rawDuration = Number(row['Event Duration'] || row.duration_min || '30');
    const durationMin =
      Number.isFinite(rawDuration) && rawDuration > 0 ? Math.trunc(rawDuration) : 30;

    if (!eventMap.has(slug)) {
      eventMap.set(slug, {
        slug,
        name: eventName,
        durationMin,
        description: null,
        meetingUrl: null,
        isActive: true,
      });
    }

    const hostTz = row['Host Time Zone'] || row.host_timezone;
    if (hostTz && hostTz.trim()) {
      timezone = hostTz.trim();
    }

    const statusVal = (row.Canceled || row.canceled || row.status || row.Status || '')
      .trim()
      .toLowerCase();
    const canceled =
      statusVal === 'true' ||
      statusVal === 'yes' ||
      statusVal === '1' ||
      statusVal === 'canceled' ||
      statusVal === 'cancelled';
    if (canceled) {
      skippedCanceled += 1;
      return;
    }

    const rawStart = row['Start Date & Time'] || row.start_utc || '';
    const startDate = rawStart ? new Date(rawStart) : null;
    if (startDate && !Number.isNaN(startDate.getTime())) {
      const rawEnd = row['End Date & Time'] || row.end_utc || '';
      const parsedEnd = rawEnd ? new Date(rawEnd) : null;
      const endDate =
        parsedEnd && !Number.isNaN(parsedEnd.getTime())
          ? parsedEnd
          : new Date(startDate.getTime() + durationMin * 60 * 1000);

      bookings.push({
        id: row.UUID || `csv_bk_${idx + 1}`,
        eventSlug: slug,
        guestName: row['Invitee Name'] || row.guest_name || 'Guest',
        guestEmail: row['Invitee Email'] || row.guest_email || 'guest@example.com',
        notes: row['Question 1'] || row.notes || null,
        startUtc: startDate.toISOString(),
        endUtc: endDate.toISOString(),
        status: 'confirmed',
      });
    }
  });

  if (skippedCanceled > 0) {
    onInfo?.(`Skipped ${skippedCanceled} canceled booking(s) from Calendly CSV.`);
  }
  return {
    host: {
      name: rows[0]?.['User Name'] || 'Calendar Host',
      timezone,
      meetingUrl: null,
      theme,
    },
    eventTypes: [...eventMap.values()],
    availabilityRules: defaultWeekdayRules(),
    bookings,
    icalUrl,
  };
}

export function buildCalendlyFreshData(input: {
  theme: ThemeName;
  name?: string;
  timezone?: string;
  eventTitle?: string;
  durationMin?: number;
  meetingUrl?: string;
  icalUrl?: string;
}): CalendlyData {
  const hostName = input.name?.trim() || 'Calendar Host';
  const eventTitle = input.eventTitle?.trim() || '30-Min Intro Call';
  const durationMin = Math.max(5, Math.min(240, input.durationMin ?? 30));
  const safeMeetingUrl = input.meetingUrl ? sanitizeHttpUrl(input.meetingUrl) : null;
  return {
    host: {
      name: hostName,
      timezone: normalizeTimeZone(input.timezone),
      meetingUrl: safeMeetingUrl,
      theme: input.theme,
    },
    eventTypes: [
      {
        slug: slugify(eventTitle, 'intro'),
        name: eventTitle,
        durationMin,
        description: 'Pick any open time slot that fits your schedule.',
        meetingUrl: safeMeetingUrl,
        isActive: true,
      },
    ],
    availabilityRules: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
      dayOfWeek,
      startTime: '09:00',
      endTime: '17:00',
    })),
    bookings: [],
    icalUrl: input.icalUrl,
  };
}

export const calendlyAdapter: EscapeAdapter<CalendlyData> = {
  id: 'calendly',
  displayName: 'Calendly',
  defaultMonthlyCostUsd: 12,

  async extract(input: AdapterInput): Promise<CalendlyData> {
    let icalUrl = input.icalUrl;
    if (icalUrl) {
      const safe = sanitizeHttpUrl(icalUrl);
      if (!safe) {
        throw new Error('ICAL_URL must be a valid http:// or https:// URL.');
      }
      icalUrl = safe;
    }

    if (input.demo) {
      return buildCalendlyDemoData(input.theme, icalUrl);
    }

    if (input.fresh) {
      const detectedTz = normalizeTimeZone(
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      );
      const name = await promptOptionalText({
        message: 'Your display name',
        placeholder: 'Your Name',
        defaultValue: 'Calendar Host',
      });
      const tzOptions = [
        ...(COMMON_TIMEZONES.some((t) => t.value === detectedTz)
          ? [
              {
                value: detectedTz,
                label: `${COMMON_TIMEZONES.find((t) => t.value === detectedTz)!.label} (detected)`,
              },
              ...COMMON_TIMEZONES.filter((t) => t.value !== detectedTz),
            ]
          : [
              { value: detectedTz, label: `${detectedTz} (detected)` },
              ...COMMON_TIMEZONES,
            ]),
        { value: '__other__', label: 'Other (enter timezone manually)' },
      ];
      const pickedTz = await select<string>({
        message: 'Your timezone',
        options: tzOptions,
      });
      if (isCancel(pickedTz)) {
        throw new AdapterUserCancelledError();
      }
      let timezone = pickedTz;
      if (pickedTz === '__other__') {
        const enteredTz = await text({
          message: 'Enter IANA timezone (e.g. Asia/Kolkata, America/New_York, UTC)',
          placeholder: detectedTz,
          defaultValue: detectedTz,
          validate: (val) => {
            const trimmed = val.trim();
            if (!trimmed) return undefined;
            if (!isValidTimeZone(trimmed)) {
              return `Invalid timezone "${trimmed}". Use a valid name like Asia/Kolkata, America/New_York, or UTC.`;
            }
            return undefined;
          },
        });
        if (isCancel(enteredTz)) {
          throw new AdapterUserCancelledError();
        }
        timezone = normalizeTimeZone(enteredTz, detectedTz);
      }
      const eventTitle = await promptOptionalText({
        message: 'First meeting type title',
        placeholder: '30-Min Intro Call',
        defaultValue: '30-Min Intro Call',
      });
      const enteredMeetingUrl = await promptOptionalText({
        message:
          'Default video meeting link (e.g. Google Meet / Zoom, press Enter to skip)',
        placeholder: 'https://meet.google.com/abc-defg-hij',
      });
      let validMeetingUrl: string | undefined;
      if (enteredMeetingUrl) {
        const safe = sanitizeHttpUrl(enteredMeetingUrl);
        if (!safe) {
          input.onWarn?.('Skipped invalid meeting URL; set it anytime in Admin -> Host Settings.');
        } else if (isLikelyPlaceholderUrl(safe)) {
          input.onWarn?.(
            'Skipped placeholder meeting URL; replace it with your real Google Meet or Zoom link in Admin -> Host Settings.',
          );
        } else {
          validMeetingUrl = safe;
        }
      }
      const enteredIcal = await promptOptionalText({
        message:
          'Optional: private Google/iCloud .ics URL for busy-slot checks (press Enter to skip)',
        placeholder: 'https://calendar.google.com/calendar/ical/.../basic.ics',
      });
      let validIcal = icalUrl;
      if (enteredIcal) {
        const safe = sanitizeHttpUrl(enteredIcal);
        if (!safe) {
          input.onWarn?.('Skipped invalid .ics URL; configure ICAL_URL later if needed.');
        } else if (isLikelyPlaceholderUrl(safe)) {
          input.onWarn?.(
            'Skipped placeholder .ics URL; copy your real secret iCal address from Google Calendar Settings.',
          );
        } else {
          validIcal = safe;
        }
      }
      return buildCalendlyFreshData({
        theme: input.theme,
        name,
        timezone,
        eventTitle,
        meetingUrl: validMeetingUrl,
        icalUrl: validIcal,
      });
    }

    if (input.filePath) {
      return extractCalendlyFromCsv(input.filePath, input.theme, icalUrl, input.onInfo);
    }

    const token =
      input.token ??
      (await promptPasswordToken({
        message: 'Enter your Calendly Personal Access Token',
      }));

    if (icalUrl === undefined && !input.token) {
      const enteredIcal = await promptOptionalText({
        message:
          'Optional: private Google/iCloud .ics URL for busy-slot checks (stored only in secrets, press Enter to skip)',
        placeholder: 'https://calendar.google.com/calendar/ical/.../basic.ics',
      });
      if (enteredIcal) {
        const safe = sanitizeHttpUrl(enteredIcal);
        if (!safe) {
          input.onWarn?.('Ignored invalid .ics URL (must start with http:// or https://).');
        } else if (isLikelyPlaceholderUrl(safe)) {
          input.onWarn?.(
            'Skipped placeholder .ics URL; copy your real secret iCal address from Google Calendar Settings.',
          );
        } else {
          icalUrl = safe;
        }
      }
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    const fetchCtx = {
      service: 'Calendly',
      tokenHint:
        'Generate a Personal Access Token at Calendly -> Integrations -> API & Webhooks.',
      fallbackHint: '--csv <events.csv> or --demo',
    };

    const meRes = await fetchWithFriendlyErrors(
      'https://api.calendly.com/users/me',
      { headers },
      fetchCtx,
    );
    const me = MeSchema.parse(await meRes.json()).resource;

    const etUrl = new URL('https://api.calendly.com/event_types');
    etUrl.searchParams.set('user', me.uri);
    etUrl.searchParams.set('active', 'true');
    const etRes = await fetchWithFriendlyErrors(etUrl.toString(), { headers }, fetchCtx);
    const etParsed = EventTypesSchema.parse(await etRes.json());

    const uriToSlug = new Map<string, string>();
    const usedSlugs = new Set<string>();
    const eventTypes: CalendlyEventTypeRecord[] = etParsed.collection.map((et) => {
      let base = slugify(et.slug || et.name, 'meeting');
      let slug = base;
      let n = 2;
      while (usedSlugs.has(slug)) {
        slug = `${base}-${n++}`;
      }
      usedSlugs.add(slug);
      uriToSlug.set(et.uri, slug);

      const firstLoc = et.locations?.find((l) => l.location)?.location ?? null;
      const safeLoc = sanitizeHttpUrl(firstLoc);
      return {
        slug,
        name: et.name,
        durationMin: Math.max(5, Math.trunc(et.duration)),
        description: et.description_plain?.trim() || null,
        meetingUrl: safeLoc,
        isActive: et.active ?? true,
      };
    });

    const availUrl = new URL('https://api.calendly.com/user_availability_schedules');
    availUrl.searchParams.set('user', me.uri);
    const availRes = await fetchWithFriendlyErrors(
      availUrl.toString(),
      { headers },
      fetchCtx,
    );
    const availParsed = AvailabilitySchema.parse(await availRes.json());
    const primarySchedule =
      availParsed.collection.find((s) => s.default) ?? availParsed.collection[0];

    const availabilityRules: CalendlyAvailabilityRule[] = [];
    if (primarySchedule) {
      for (const rule of primarySchedule.rules) {
        if (rule.type !== 'wday' || !rule.wday) continue;
        const dayOfWeek = WDAY_MAP[rule.wday.toLowerCase()];
        if (dayOfWeek === undefined) continue;
        for (const interval of rule.intervals ?? []) {
          availabilityRules.push({
            dayOfWeek,
            startTime: interval.from,
            endTime: interval.to,
          });
        }
      }
    }
    if (availabilityRules.length === 0) {
      availabilityRules.push(...defaultWeekdayRules());
    }

    const schedUrl = new URL('https://api.calendly.com/scheduled_events');
    schedUrl.searchParams.set('user', me.uri);
    schedUrl.searchParams.set('status', 'active');
    schedUrl.searchParams.set('min_start_time', new Date().toISOString());
    const schedRes = await fetchWithFriendlyErrors(
      schedUrl.toString(),
      { headers },
      fetchCtx,
    );
    const schedParsed = ScheduledEventsSchema.parse(await schedRes.json());

    const bookings: CalendlyBookingRecord[] = [];
    for (const ev of schedParsed.collection) {
      const eventId = ev.uri.split('/').filter(Boolean).pop() ?? `evt_${bookings.length + 1}`;
      const eventSlug =
        (ev.event_type && uriToSlug.get(ev.event_type)) ||
        eventTypes[0]?.slug ||
        'meeting';

      let guestName = 'Guest';
      let guestEmail = 'guest@example.com';
      let notes: string | null = null;
      try {
        const invRes = await fetchWithFriendlyErrors(
          `${ev.uri}/invitees`,
          { headers },
          fetchCtx,
        );
        const invParsed = InviteesSchema.parse(await invRes.json());
        const firstInvitee = invParsed.collection[0];
        if (firstInvitee) {
          guestName = firstInvitee.name;
          guestEmail = firstInvitee.email;
          const qa = firstInvitee.questions_and_answers
            ?.map((item) =>
              item.answer ? `${item.question ?? 'Note'}: ${item.answer}` : '',
            )
            .filter(Boolean)
            .join('\n');
          notes = qa || null;
        }
      } catch {
        input.onWarn?.(`Could not fetch invitees for scheduled event ${eventId}; preserving busy block.`);
      }

      bookings.push({
        id: eventId,
        eventSlug,
        guestName,
        guestEmail,
        notes,
        startUtc: ev.start_time,
        endUtc: ev.end_time,
        status: 'confirmed',
      });
    }

    return {
      host: {
        name: me.name,
        timezone: primarySchedule?.timezone || me.timezone || 'UTC',
        meetingUrl: eventTypes[0]?.meetingUrl ?? null,
        theme: input.theme,
      },
      eventTypes,
      availabilityRules,
      bookings,
      icalUrl,
    };
  },

  summarize(data: CalendlyData): string {
    return `Extracted ${data.eventTypes.length} event type(s), ${data.availabilityRules.length} availability rule(s), and ${data.bookings.length} upcoming booking(s)`;
  },

  toSeedSql(data: CalendlyData): string {
    const statements: string[] = [
      `INSERT OR REPLACE INTO host_profile (id, name, timezone, meeting_url, theme) VALUES (1, ${sqlText(data.host.name)}, ${sqlText(data.host.timezone)}, ${sqlNullableText(data.host.meetingUrl)}, ${sqlText(data.host.theme)});`,
    ];

    for (const et of data.eventTypes) {
      statements.push(
        `INSERT OR REPLACE INTO event_types (slug, name, duration_min, description, meeting_url, is_active) VALUES (${sqlText(et.slug)}, ${sqlText(et.name)}, ${sqlInt(et.durationMin)}, ${sqlNullableText(et.description)}, ${sqlNullableText(et.meetingUrl)}, ${sqlBool(et.isActive)});`,
      );
    }

    for (const rule of data.availabilityRules) {
      statements.push(
        `INSERT INTO availability_rules (day_of_week, start_time, end_time) VALUES (${sqlInt(rule.dayOfWeek)}, ${sqlText(rule.startTime)}, ${sqlText(rule.endTime)});`,
      );
    }

    for (const b of data.bookings) {
      statements.push(
        `INSERT OR REPLACE INTO bookings (id, event_slug, guest_name, guest_email, notes, start_utc, end_utc, status) VALUES (${sqlText(b.id)}, ${sqlText(b.eventSlug)}, ${sqlText(b.guestName)}, ${sqlText(b.guestEmail)}, ${sqlNullableText(b.notes)}, ${sqlText(b.startUtc)}, ${sqlText(b.endUtc)}, ${sqlText(b.status)});`,
      );
    }

    return statements.join('\n');
  },
};
