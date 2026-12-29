import { describe, it, expect } from 'vitest';
import {
  DEFAULT_LDX_HALF_LIFE_HOURS,
  DEFAULT_LDX_TMAX_HOURS,
  activeLisdexamfetamineAt,
  isLisdexamfetamineName,
  ldxEliminationRate,
  lisdexamfetamineAtBedtime,
  lisdexamfetamineCurve,
  lisdexamfetaminePeak,
  lisdexamfetamineThresholdCrossingTime,
} from '@workspace/shared';
import type { LisdexamfetamineDose } from '@workspace/shared';
import { resolveEntryDoseMg } from '../services/lisdexamfetamineKineticsService.js';

describe('isLisdexamfetamineName', () => {
  it('matches common brand and generic names case- and accent-insensitively', () => {
    expect(isLisdexamfetamineName('Venvanse 50mg')).toBe(true);
    expect(isLisdexamfetamineName('VENVANSE')).toBe(true);
    expect(isLisdexamfetamineName('Vyvanse 30 mg')).toBe(true);
    expect(isLisdexamfetamineName('Elvanse')).toBe(true);
    expect(isLisdexamfetamineName('Dimesilato de Lisdexanfetamina')).toBe(true);
    expect(isLisdexamfetamineName('Lisdexamfetamine')).toBe(true);
    expect(isLisdexamfetamineName('Juneve 70mg')).toBe(true);
  });

  it('does not match unrelated medications or empty values', () => {
    expect(isLisdexamfetamineName('Creatina')).toBe(false);
    expect(isLisdexamfetamineName('Ibuprofeno 400mg')).toBe(false);
    expect(isLisdexamfetamineName('')).toBe(false);
    expect(isLisdexamfetamineName(null)).toBe(false);
    expect(isLisdexamfetamineName(undefined)).toBe(false);
  });
});

describe('Lisdexamfetamine Kinetics Mathematical Model', () => {
  const t0 = new Date('2026-09-05T07:00:00.000Z');
  const dose50: LisdexamfetamineDose = { at: t0.toISOString(), mg: 50 };

  it('starts at 0 at dose time, peaks at tMax, and decays afterward', () => {
    expect(activeLisdexamfetamineAt([dose50], t0)).toBe(0);

    const tPeak = new Date(t0.getTime() + DEFAULT_LDX_TMAX_HOURS * 3600 * 1000);
    const peakExpected =
      50 *
      Math.exp(
        -ldxEliminationRate(DEFAULT_LDX_HALF_LIFE_HOURS) *
          DEFAULT_LDX_TMAX_HOURS
      );
    const atPeak = activeLisdexamfetamineAt([dose50], tPeak);
    expect(atPeak).toBeCloseTo(peakExpected, 1);

    const tBefore = new Date(t0.getTime() + 1.5 * 3600 * 1000);
    const tAfter = new Date(t0.getTime() + 12 * 3600 * 1000);
    expect(activeLisdexamfetamineAt([dose50], tBefore)).toBeLessThan(atPeak);
    expect(activeLisdexamfetamineAt([dose50], tAfter)).toBeLessThan(atPeak);
  });

  it('returns 0 for empty doses, future doses, or invalid parameters', () => {
    expect(activeLisdexamfetamineAt([], t0)).toBe(0);
    const beforeDose = new Date(t0.getTime() - 60 * 1000);
    expect(activeLisdexamfetamineAt([dose50], beforeDose)).toBe(0);
    expect(activeLisdexamfetamineAt([dose50], t0, 0, 4)).toBe(0);
    expect(activeLisdexamfetamineAt([dose50], t0, 10, 0)).toBe(0);
  });

  it('superimposes multiple doses additively', () => {
    const tLater = new Date(t0.getTime() + 6 * 3600 * 1000);
    const d1: LisdexamfetamineDose = { at: t0.toISOString(), mg: 30 };
    const d2: LisdexamfetamineDose = { at: tLater.toISOString(), mg: 30 };
    const target = new Date(t0.getTime() + 10 * 3600 * 1000);

    const combined = activeLisdexamfetamineAt([d1, d2], target);
    const sum =
      activeLisdexamfetamineAt([d1], target) +
      activeLisdexamfetamineAt([d2], target);
    expect(combined).toBeCloseTo(sum, 1);
  });

  it('projects bedtime residual accurately', () => {
    const bedtime = new Date('2026-09-05T22:30:00.000Z');
    const bedtimeVal = lisdexamfetamineAtBedtime([dose50], bedtime);
    expect(bedtimeVal).toBeGreaterThan(10);
    expect(bedtimeVal).toBeLessThan(25);
  });

  it('samples curve points including exact dose start and locates the peak', () => {
    const from = new Date('2026-09-05T06:00:00.000Z');
    const to = new Date('2026-09-05T23:00:00.000Z');
    const curve = lisdexamfetamineCurve([dose50], from, to, 10, 4, 15);

    expect(curve.length).toBeGreaterThan(10);
    expect(curve.some((p) => p.t === t0.getTime() && p.mg === 0)).toBe(true);

    const peak = lisdexamfetaminePeak([dose50], from, to, 10, 4, 15);
    expect(peak).not.toBeNull();
    const peakOffsetHours = (peak!.at - t0.getTime()) / (3600 * 1000);
    expect(peakOffsetHours).toBeGreaterThanOrEqual(3.7);
    expect(peakOffsetHours).toBeLessThanOrEqual(4.3);
  });

  it('finds threshold crossing time after peak or returns null when never above', () => {
    const crossing = lisdexamfetamineThresholdCrossingTime([dose50], 10, 4, 15);
    expect(crossing).not.toBeNull();
    const crossingMs = new Date(crossing!).getTime();
    const peakMs = t0.getTime() + 4 * 3600 * 1000;
    expect(crossingMs).toBeGreaterThan(peakMs);

    const neverAbove = lisdexamfetamineThresholdCrossingTime(
      [{ at: t0.toISOString(), mg: 10 }],
      10,
      4,
      15
    );
    expect(neverAbove).toBeNull();
  });
});

describe('resolveEntryDoseMg', () => {
  it('resolves direct mg doses', () => {
    expect(
      resolveEntryDoseMg({
        dose_amount_snapshot: 50,
        dose_unit_snapshot: 'mg',
      })
    ).toBe(50);
  });

  it('resolves mcg doses to mg', () => {
    expect(
      resolveEntryDoseMg({
        dose_amount_snapshot: 5000,
        dose_unit_snapshot: 'mcg',
      })
    ).toBe(5);
  });

  it('multiplies capsule count by strength snapshot in mg', () => {
    expect(
      resolveEntryDoseMg({
        dose_amount_snapshot: 2,
        dose_unit_snapshot: 'capsule',
        strength_value_snapshot: 30,
        strength_unit_snapshot: 'mg',
      })
    ).toBe(60);
  });

  it('falls back to parsing mg from medication name', () => {
    expect(
      resolveEntryDoseMg({
        med_name_snapshot: 'Venvanse 30mg',
        dose_amount_snapshot: 1,
        dose_unit_snapshot: 'cápsula',
      })
    ).toBe(30);
  });

  it('returns null when dose cannot be determined', () => {
    expect(
      resolveEntryDoseMg({
        med_name_snapshot: 'Venvanse',
        dose_amount_snapshot: 1,
        dose_unit_snapshot: 'capsule',
      })
    ).toBeNull();
  });
});
