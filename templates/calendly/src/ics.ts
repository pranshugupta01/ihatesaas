export interface BusyInterval {
  startMs: number;
  endMs: number;
}

const WEEKDAY_NUM: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  const asUtc = Date.UTC(
    map.year ?? 1970,
    (map.month ?? 1) - 1,
    map.day ?? 1,
    hour,
    map.minute ?? 0,
    map.second ?? 0,
  );
  return asUtc - utcMs;
}

export function zonedDateTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    const offset1 = getTimeZoneOffsetMs(naiveUtc, timeZone);
    const guess = naiveUtc - offset1;
    const offset2 = getTimeZoneOffsetMs(guess, timeZone);
    return naiveUtc - offset2;
  } catch {
    return naiveUtc;
  }
}

function parseIcsTimestamp(
  rawValue: string,
  tzid: string | null,
  isAllDay: boolean,
): number | null {
  const val = rawValue.trim();
  const dateOnly = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    return tzid ? zonedDateTimeToUtcMs(y, m, d, 0, 0, 0, tzid) : Date.UTC(y, m - 1, d, 0, 0, 0);
  }

  const dtMatch = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!dtMatch) return null;
  const y = Number(dtMatch[1]);
  const m = Number(dtMatch[2]);
  const d = Number(dtMatch[3]);
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = dtMatch[7] === 'Z';

  if (isUtc || !tzid || isAllDay) {
    return Date.UTC(y, m - 1, d, hh, mm, ss);
  }
  return zonedDateTimeToUtcMs(y, m, d, hh, mm, ss, tzid);
}

export function parseIcsBusyBlocks(
  icsText: string,
  rangeStartMs: number,
  rangeEndMs: number,
): BusyInterval[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const intervals: BusyInterval[] = [];
  let inEvent = false;
  let dtStartRaw = '';
  let dtStartTz: string | null = null;
  let dtStartAllDay = false;
  let dtEndRaw = '';
  let dtEndTz: string | null = null;
  let dtEndAllDay = false;
  let rruleRaw = '';
  let transparent = false;

  const flushEvent = () => {
    if (transparent || !dtStartRaw) return;
    const startMs = parseIcsTimestamp(dtStartRaw, dtStartTz, dtStartAllDay);
    if (startMs === null) return;

    let endMs = dtEndRaw
      ? parseIcsTimestamp(dtEndRaw, dtEndTz ?? dtStartTz, dtEndAllDay)
      : null;
    if (endMs === null || endMs <= startMs) {
      endMs = startMs + (dtStartAllDay ? 24 * 60 * 60 * 1000 : 30 * 60 * 1000);
    }
    const durationMs = endMs - startMs;

    if (!rruleRaw) {
      if (endMs > rangeStartMs && startMs < rangeEndMs) {
        intervals.push({ startMs, endMs });
      }
      return;
    }

    // Basic RFC 5545 weekly RRULE expansion
    const rruleParts = new Map<string, string>();
    for (const seg of rruleRaw.split(';')) {
      const [k, v] = seg.split('=');
      if (k && v) rruleParts.set(k.toUpperCase(), v);
    }
    if (rruleParts.get('FREQ')?.toUpperCase() !== 'WEEKLY') {
      if (endMs > rangeStartMs && startMs < rangeEndMs) {
        intervals.push({ startMs, endMs });
      }
      return;
    }

    const intervalWeeks = Math.max(1, Number(rruleParts.get('INTERVAL') ?? '1') || 1);
    const maxCount = Number(rruleParts.get('COUNT') ?? '200') || 200;
    const untilStr = rruleParts.get('UNTIL');
    const untilMs = untilStr
      ? parseIcsTimestamp(untilStr, null, false) ?? rangeEndMs
      : rangeEndMs;
    const effectiveEnd = Math.min(rangeEndMs, untilMs);

    const byDayList = rruleParts
      .get('BYDAY')
      ?.split(',')
      .map((d) => WEEKDAY_NUM[d.trim().slice(-2).toUpperCase()])
      .filter((n): n is number => n !== undefined);

    const allowedDays =
      byDayList && byDayList.length > 0
        ? new Set(byDayList)
        : new Set([new Date(startMs).getUTCDay()]);

    const dayMs = 24 * 60 * 60 * 1000;
    const weekStartAnchor = startMs - new Date(startMs).getUTCDay() * dayMs;
    let emitted = 0;

    for (let cursor = startMs; cursor <= effectiveEnd && emitted < maxCount; cursor += dayMs) {
      const d = new Date(cursor);
      const weeksSince = Math.floor((cursor - weekStartAnchor) / (7 * dayMs));
      if (weeksSince % intervalWeeks !== 0) continue;
      if (!allowedDays.has(d.getUTCDay())) continue;

      emitted++;
      const occEnd = cursor + durationMs;
      if (occEnd > rangeStartMs && cursor < rangeEndMs) {
        intervals.push({ startMs: cursor, endMs: occEnd });
      }
    }
  };

  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      dtStartRaw = '';
      dtStartTz = null;
      dtStartAllDay = false;
      dtEndRaw = '';
      dtEndTz = null;
      dtEndAllDay = false;
      rruleRaw = '';
      transparent = false;
      continue;
    }
    if (upper === 'END:VEVENT') {
      flushEvent();
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const propPart = line.slice(0, colonIdx);
    const valuePart = line.slice(colonIdx + 1).trim();
    const [propNameRaw, ...paramParts] = propPart.split(';');
    const propName = (propNameRaw ?? '').toUpperCase();

    const tzParam = paramParts.find((p) => p.toUpperCase().startsWith('TZID='));
    const tz = tzParam ? tzParam.slice(5).trim() : null;
    const isDate = paramParts.some((p) => p.toUpperCase() === 'VALUE=DATE');

    if (propName === 'DTSTART') {
      dtStartRaw = valuePart;
      dtStartTz = tz;
      dtStartAllDay = isDate;
    } else if (propName === 'DTEND') {
      dtEndRaw = valuePart;
      dtEndTz = tz;
      dtEndAllDay = isDate;
    } else if (propName === 'RRULE') {
      rruleRaw = valuePart;
    } else if (propName === 'TRANSP' && valuePart.toUpperCase() === 'TRANSPARENT') {
      transparent = true;
    }
  }

  return intervals;
}

export async function fetchIcsBusyBlocks(
  icalUrl: string | undefined,
  rangeStartMs: number,
  rangeEndMs: number,
): Promise<BusyInterval[]> {
  if (!icalUrl) return [];
  try {
    let text: string | null = null;
    const cacheStorage =
      typeof caches !== 'undefined'
        ? (caches as unknown as { default?: Cache }).default
        : undefined;

    if (cacheStorage) {
      const cacheKey = new Request(icalUrl, { method: 'GET' });
      const cached = await cacheStorage.match(cacheKey);
      if (cached) {
        text = await cached.text();
      } else {
        const res = await fetch(icalUrl, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return [];
        text = await res.text();
        await cacheStorage.put(
          cacheKey,
          new Response(text, {
            headers: {
              'Content-Type': 'text/calendar',
              'Cache-Control': 'public, max-age=120',
            },
          }),
        );
      }
    } else {
      const res = await fetch(icalUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return [];
      text = await res.text();
    }

    return text ? parseIcsBusyBlocks(text, rangeStartMs, rangeEndMs) : [];
  } catch {
    return [];
  }
}

function formatIcsUtc(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function renderInviteIcs(input: {
  id: string;
  eventName: string;
  hostName: string;
  guestName: string;
  guestEmail: string;
  notes: string | null;
  meetingUrl: string | null;
  startUtc: string;
  endUtc: string;
}): string {
  const dtStamp = formatIcsUtc(new Date().toISOString());
  const dtStart = formatIcsUtc(input.startUtc);
  const dtEnd = formatIcsUtc(input.endUtc);
  const summary = `${input.eventName} — ${input.hostName} & ${input.guestName}`;
  const descParts = [
    `Booked via self-hosted Calendly replacement.`,
    input.meetingUrl ? `Meeting link: ${input.meetingUrl}` : '',
    input.notes ? `Notes: ${input.notes}` : '',
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ihatesaas//Calendly Escape//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.id}@ihatesaas.local`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
    ...(input.meetingUrl ? [`LOCATION:${escapeIcsText(input.meetingUrl)}`] : []),
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.join('\r\n') + '\r\n';
}
