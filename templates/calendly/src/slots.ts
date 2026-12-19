import { zonedDateTimeToUtcMs, type BusyInterval } from './ics.js';

export interface AvailabilityRuleRow {
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface AvailableSlot {
  date: string; // YYYY-MM-DD in host timezone
  startUtc: string;
  endUtc: string;
}

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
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

export function isValidTimeZone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(raw: string | null | undefined, fallback = 'UTC'): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return fallback;
  if (trimmed === 'Asia/Calcutta') return 'Asia/Kolkata';
  return isValidTimeZone(trimmed) ? trimmed : fallback;
}

function parseHm(hm: string): { hour: number; minute: number } | null {
  const m = hm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function getMonthRangeUtc(year: number, month: number): {
  daysInMonth: number;
  rangeStartMs: number;
  rangeEndMs: number;
} {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rangeStartMs = Date.UTC(year, month - 1, 1, 0, 0, 0) - 24 * 60 * 60 * 1000;
  const rangeEndMs =
    Date.UTC(year, month - 1, daysInMonth, 23, 59, 59) + 24 * 60 * 60 * 1000;
  return { daysInMonth, rangeStartMs, rangeEndMs };
}

export function computeAvailableSlots(input: {
  year: number;
  month: number; // 1-12
  durationMin: number;
  hostTimezone: string;
  rules: AvailabilityRuleRow[];
  busyIntervals: BusyInterval[];
  nowMs?: number;
}): AvailableSlot[] {
  const { daysInMonth } = getMonthRangeUtc(input.year, input.month);
  const nowMs = input.nowMs ?? Date.now();
  const hostTimezone = normalizeTimeZone(input.hostTimezone);
  const durationMs = Math.max(5, input.durationMin) * 60 * 1000;
  const slots: AvailableSlot[] = [];
  const seenStartUtc = new Set<string>();

  for (let day = 1; day <= daysInMonth; day++) {
    const weekday = new Date(Date.UTC(input.year, input.month - 1, day)).getUTCDay();
    const dayRules = input.rules.filter((r) => r.day_of_week === weekday);
    if (dayRules.length === 0) continue;

    const dateStr = `${input.year}-${String(input.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    for (const rule of dayRules) {
      const startHm = parseHm(rule.start_time);
      const endHm = parseHm(rule.end_time);
      if (!startHm || !endHm) continue;

      const windowStartMs = zonedDateTimeToUtcMs(
        input.year,
        input.month,
        day,
        startHm.hour,
        startHm.minute,
        0,
        hostTimezone,
      );
      const windowEndMs = zonedDateTimeToUtcMs(
        input.year,
        input.month,
        day,
        endHm.hour,
        endHm.minute,
        0,
        hostTimezone,
      );

      for (
        let cursor = windowStartMs;
        cursor + durationMs <= windowEndMs;
        cursor += durationMs
      ) {
        if (cursor <= nowMs) continue;
        const slotEnd = cursor + durationMs;
        const overlaps = input.busyIntervals.some(
          (b) => cursor < b.endMs && slotEnd > b.startMs,
        );
        if (!overlaps) {
          const startIso = new Date(cursor).toISOString();
          if (!seenStartUtc.has(startIso)) {
            seenStartUtc.add(startIso);
            slots.push({
              date: dateStr,
              startUtc: startIso,
              endUtc: new Date(slotEnd).toISOString(),
            });
          }
        }
      }
    }
  }

  return slots.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
}
