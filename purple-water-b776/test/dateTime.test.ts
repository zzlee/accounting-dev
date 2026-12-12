import { describe, it, expect } from 'vitest';
import {
	currentMonthRangeUtc,
	monthRangeUtc,
	resolveTimeZone,
	toUtcIso,
	toUtcIsoBoundary,
} from '../src/dateTime';

describe('toUtcIso', () => {
	it('reads date-only input as start of day in Asia/Taipei by default', () => {
		expect(toUtcIso('2026-12-12')).toBe('2026-12-11T16:00:00.000Z');
	});

	it('reads naive date-times as Taipei wall-clock time', () => {
		expect(toUtcIso('2026-12-12T12:00:00')).toBe('2026-12-12T04:00:00.000Z');
		expect(toUtcIso('2026-12-12T05:00')).toBe('2026-12-11T21:00:00.000Z');
	});

	it('keeps explicit offsets absolute', () => {
		expect(toUtcIso('2026-12-12T12:00:00+08:00')).toBe('2026-12-12T04:00:00.000Z');
		expect(toUtcIso('2026-12-12T04:00:00.000Z')).toBe('2026-12-12T04:00:00.000Z');
	});

	it('honours an explicit time zone, including DST zones', () => {
		expect(toUtcIso('2026-12-12', 'UTC')).toBe('2026-12-12T00:00:00.000Z');
		// New York is EST (UTC-5) in December, EDT (UTC-4) in July.
		expect(toUtcIso('2026-12-12T12:00:00', 'America/New_York')).toBe('2026-12-12T17:00:00.000Z');
		expect(toUtcIso('2026-07-12T12:00:00', 'America/New_York')).toBe('2026-07-12T16:00:00.000Z');
	});

	it('rejects calendar-invalid and malformed values', () => {
		expect(toUtcIso('2026-02-30')).toBeNull();
		expect(toUtcIso('2026-02-30T12:00:00Z')).toBeNull();
		expect(toUtcIso('2026-13-01')).toBeNull();
		expect(toUtcIso('2026-12-12T25:00:00')).toBeNull();
		expect(toUtcIso('not a date')).toBeNull();
		expect(toUtcIso('')).toBeNull();
		expect(toUtcIso(null)).toBeNull();
	});
});

describe('toUtcIsoBoundary', () => {
	it('expands date-only boundaries to the Taipei calendar day', () => {
		expect(toUtcIsoBoundary('2026-12-12', 'start')).toBe('2026-12-11T16:00:00.000Z');
		expect(toUtcIsoBoundary('2026-12-12', 'end')).toBe('2026-12-12T15:59:59.999Z');
	});

	it('leaves explicit instants untouched', () => {
		expect(toUtcIsoBoundary('2026-12-12T04:00:00.000Z', 'end')).toBe('2026-12-12T04:00:00.000Z');
	});
});

describe('month ranges', () => {
	it('uses Taipei calendar months', () => {
		expect(monthRangeUtc(2026, 12)).toEqual({
			startDateUtc: '2026-11-30T16:00:00.000Z',
			endDateUtc: '2026-12-31T15:59:59.999Z',
		});
		expect(monthRangeUtc(2026, 13)).toBeNull();
	});

	it('computes the current month in Taipei, not UTC', () => {
		// 2026-12-31T17:00Z is already 2027-01-01 01:00 in Taipei.
		expect(currentMonthRangeUtc(new Date('2026-12-31T17:00:00.000Z'))).toEqual({
			startDateUtc: '2026-12-31T16:00:00.000Z',
			endDateUtc: '2027-01-31T15:59:59.999Z',
		});
	});
});

describe('resolveTimeZone', () => {
	it('defaults to Asia/Taipei and rejects unknown zones', () => {
		expect(resolveTimeZone(undefined)).toBe('Asia/Taipei');
		expect(resolveTimeZone('')).toBe('Asia/Taipei');
		expect(resolveTimeZone('UTC')).toBe('UTC');
		expect(resolveTimeZone('Mars/Olympus')).toBeNull();
	});
});
