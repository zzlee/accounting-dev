/**
 * Date/time normalization shared by the REST API and the MCP server.
 *
 * Storage convention: `transaction_date` is a UTC ISO 8601 string
 * (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 *
 * Input convention:
 * - Values carrying an explicit offset (`Z` or `±HH:mm`) are absolute
 *   instants and are converted to UTC as-is.
 * - Date-only values (`YYYY-MM-DD`) and naive date-times
 *   (`YYYY-MM-DDTHH:mm:ss`) have no offset, so they are read as wall-clock
 *   time in `timeZone` (default {@link DEFAULT_TIME_ZONE}) instead of UTC.
 *   The Worker runtime runs in UTC, so leaving this to `new Date()` would
 *   silently shift Taipei wall-clock times by +8 hours.
 * - Calendar-invalid values (e.g. `2026-02-30`) are rejected instead of
 *   being rolled over to a different day or stored verbatim.
 */

export const DEFAULT_TIME_ZONE = 'Asia/Taipei';

const ISO_INPUT_REGEX =
	/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;

export function isValidTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone });
		return true;
	} catch {
		return false;
	}
}

/** Resolve an optional caller-supplied IANA time zone. Returns null when invalid. */
export function resolveTimeZone(timeZone?: string | null): string | null {
	if (timeZone === undefined || timeZone === null || timeZone.trim() === '') {
		return DEFAULT_TIME_ZONE;
	}
	const trimmed = timeZone.trim();
	return isValidTimeZone(trimmed) ? trimmed : null;
}

function daysInMonth(year: number, month: number): number {
	const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
	return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
	return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Offset (local wall clock minus UTC) of `timeZone` at the given instant, in ms. */
function timeZoneOffsetMs(instantMs: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
	}).formatToParts(new Date(instantMs));
	const fields: Record<string, number> = {};
	for (const part of parts) {
		if (part.type !== 'literal') fields[part.type] = Number(part.value);
	}
	const wallClockAsUtc = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
	// formatToParts has no millisecond field; compare at second precision.
	return wallClockAsUtc - Math.floor(instantMs / 1000) * 1000;
}

/** Convert a wall-clock time in `timeZone` to the corresponding UTC instant (ms). */
function zonedWallClockToUtcMs(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
	millisecond: number,
	timeZone: string,
): number {
	const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
	let utcMs = wallClockAsUtc - timeZoneOffsetMs(wallClockAsUtc, timeZone);
	// Re-check at the corrected instant so DST transitions resolve correctly.
	const correctedOffset = timeZoneOffsetMs(utcMs, timeZone);
	if (wallClockAsUtc - correctedOffset !== utcMs) {
		utcMs = wallClockAsUtc - correctedOffset;
	}
	return utcMs;
}

type ParsedInput = {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
	millisecond: number;
	hasTime: boolean;
	offset: string | null;
};

function parseIsoInput(value: unknown): ParsedInput | null {
	if (typeof value !== 'string' || value.trim() === '') return null;
	const match = ISO_INPUT_REGEX.exec(value.trim());
	if (!match) return null;
	const [, y, mo, d, h, mi, s, frac, offset] = match;
	const parsed: ParsedInput = {
		year: Number(y),
		month: Number(mo),
		day: Number(d),
		hour: h === undefined ? 0 : Number(h),
		minute: mi === undefined ? 0 : Number(mi),
		second: s === undefined ? 0 : Number(s),
		millisecond: frac === undefined ? 0 : Number(frac.padEnd(3, '0')),
		hasTime: h !== undefined,
		offset: offset ?? null,
	};
	if (!isValidCalendarDate(parsed.year, parsed.month, parsed.day)) return null;
	if (parsed.hour > 23 || parsed.minute > 59 || parsed.second > 59) return null;
	return parsed;
}

function parsedToUtcMs(parsed: ParsedInput, timeZone: string): number | null {
	if (parsed.offset) {
		const offset = parsed.offset.toUpperCase() === 'Z' ? 'Z' : parsed.offset.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
		const iso =
			`${String(parsed.year).padStart(4, '0')}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}` +
			`T${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}:${String(parsed.second).padStart(2, '0')}` +
			`.${String(parsed.millisecond).padStart(3, '0')}${offset}`;
		const ms = new Date(iso).getTime();
		return Number.isNaN(ms) ? null : ms;
	}
	return zonedWallClockToUtcMs(
		parsed.year,
		parsed.month,
		parsed.day,
		parsed.hour,
		parsed.minute,
		parsed.second,
		parsed.millisecond,
		timeZone,
	);
}

/**
 * Convert a user-supplied date into a UTC ISO string.
 * Date-only input is start of day in `timeZone`; naive date-times are read
 * as wall-clock time in `timeZone`. Returns null for invalid input.
 */
export function toUtcIso(value: unknown, timeZone: string = DEFAULT_TIME_ZONE): string | null {
	const parsed = parseIsoInput(value);
	if (!parsed) return null;
	const ms = parsedToUtcMs(parsed, timeZone);
	return ms === null ? null : new Date(ms).toISOString();
}

/**
 * Normalize a range boundary into UTC ISO.
 * Date-only `end` boundaries expand to the end of that day in `timeZone`
 * (23:59:59.999 local) so the whole local day is included.
 */
export function toUtcIsoBoundary(
	value: unknown,
	boundary: 'start' | 'end',
	timeZone: string = DEFAULT_TIME_ZONE,
): string | null {
	const parsed = parseIsoInput(value);
	if (!parsed) return null;
	if (boundary === 'end' && !parsed.hasTime) {
		const nextDay = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + 1));
		const endMs =
			zonedWallClockToUtcMs(
				nextDay.getUTCFullYear(),
				nextDay.getUTCMonth() + 1,
				nextDay.getUTCDate(),
				0,
				0,
				0,
				0,
				timeZone,
			) - 1;
		return new Date(endMs).toISOString();
	}
	const ms = parsedToUtcMs(parsed, timeZone);
	return ms === null ? null : new Date(ms).toISOString();
}

export type UtcRange = { startDateUtc: string; endDateUtc: string };

/** Inclusive UTC boundaries of a calendar month in `timeZone`. Null for an invalid year/month. */
export function monthRangeUtc(year: number, month: number, timeZone: string = DEFAULT_TIME_ZONE): UtcRange | null {
	if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
		return null;
	}
	const startMs = zonedWallClockToUtcMs(year, month, 1, 0, 0, 0, 0, timeZone);
	const nextMonth = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
	const endMs = zonedWallClockToUtcMs(nextMonth.year, nextMonth.month, 1, 0, 0, 0, 0, timeZone) - 1;
	return { startDateUtc: new Date(startMs).toISOString(), endDateUtc: new Date(endMs).toISOString() };
}

/** Inclusive UTC boundaries of the current calendar month in `timeZone`. */
export function currentMonthRangeUtc(now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): UtcRange {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: 'numeric',
	}).formatToParts(now);
	const fields: Record<string, number> = {};
	for (const part of parts) {
		if (part.type !== 'literal') fields[part.type] = Number(part.value);
	}
	// monthRangeUtc cannot return null for a real year/month pair.
	return monthRangeUtc(fields.year, fields.month, timeZone) as UtcRange;
}
