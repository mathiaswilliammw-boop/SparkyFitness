/**
 * One-compartment pharmacokinetic model for lisdexamfetamine (Venvanse / Vyvanse /
 * Elvanse) active equivalent exposure, shared by the server and the web client.
 *
 * Lisdexamfetamine is a prodrug cleaved in red blood cells to dextroamphetamine:
 * unlike caffeine (instantaneous spike + exponential decay), it exhibits a
 * delayed rise to peak concentration (tMax ~3.5-4.5 h, default 4 h) followed by
 * first-order elimination (t½ ~10-12 h, default 10 h). We model that with the
 * Bateman function (matching `glp1.ts`), operating in hours to fit the Diary's
 * day-scale chart.
 *
 * IMPORTANT: This is an illustrative estimate for visualization and self-tracking
 * only. Real plasma levels vary with metabolism, urine pH, food intake, and other
 * factors. It is NOT a measured blood level and must not be used for clinical
 * dosing decisions.
 */
import { curveSampleTimes, instantToMs } from '../utils/curveSampling.ts';

export interface LisdexamfetamineDose {
  at: string; // ISO instant, UTC
  mg: number;
  name?: string;
  is_estimated?: boolean;
}

/** Active dextroamphetamine elimination half-life in hours (typical adult average). */
export const DEFAULT_LDX_HALF_LIFE_HOURS = 10;
export const LDX_HALF_LIFE_RANGE = { min: 6, max: 16 } as const;

/** Time to peak active concentration in hours (typical fasting adult average). */
export const DEFAULT_LDX_TMAX_HOURS = 4;
export const LDX_TMAX_RANGE = { min: 2, max: 7 } as const;

/**
 * Residual active equivalent at bedtime commonly flagged as potentially
 * sleep-disrupting (display threshold only, not a clinical cutoff or stored preference).
 */
export const LDX_BEDTIME_THRESHOLD_MG = 15;

/** Doses older than this (~7 half-lives) contribute <1%; the query window bound. */
export const LDX_LOOKBACK_HOURS = 72;

/** Typical clinical onset and duration window relative to dose time, in hours. */
export const LDX_TYPICAL_ONSET_HOURS = 1.5;
export const LDX_TYPICAL_DURATION_HOURS = 12;

/**
 * Known brand and generic names for lisdexamfetamine (matched case- and
 * accent-insensitively as substrings against medication names).
 */
export const LDX_NAME_PATTERNS = [
  'venvanse',
  'vyvanse',
  'elvanse',
  'lisdexanfetamina',
  'lisdexamfetamine',
  'juneve',
  'tyvense',
  'samexid',
  'aduvanz',
] as const;

const MAX_ABSORPTION_RATE = Number.MAX_SAFE_INTEGER;
const HOUR_MS = 60 * 60 * 1000;

function normalizeForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** True when a medication name matches Venvanse / lisdexamfetamine aliases. */
export function isLisdexamfetamineName(name: string | null | undefined): boolean {
  if (!name) return false;
  const normalized = normalizeForMatch(name);
  if (!normalized) return false;
  return LDX_NAME_PATTERNS.some((pattern) => normalized.includes(pattern));
}

/** First-order elimination rate constant (per hour) from a half-life in hours. */
export function ldxEliminationRate(halfLifeHours: number): number {
  return Math.LN2 / halfLifeHours;
}

/**
 * First-order absorption rate constant (per hour) that places a single-dose
 * Bateman peak at `tMaxHours`, solved by bisection (same approach as `glp1.ts`).
 */
export function ldxAbsorptionRate(
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS
): number {
  const ke = ldxEliminationRate(halfLifeHours);
  if (!(tMaxHours > 0) || !Number.isFinite(tMaxHours)) return ke * 4;

  const peakAt = (ka: number) => Math.log(ka / ke) / (ka - ke);

  let lo = ke * 1.000001;
  let hi = ke * 2;
  while (peakAt(hi) > tMaxHours && hi < MAX_ABSORPTION_RATE) {
    hi = Math.min(hi * 2, MAX_ABSORPTION_RATE);
  }

  if (peakAt(hi) > tMaxHours) return MAX_ABSORPTION_RATE;
  if (peakAt(lo) < tMaxHours) return lo;

  for (let i = 0; i < 100; i += 1) {
    const mid = (lo + hi) / 2;
    if (peakAt(mid) > tMaxHours) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Estimated active lisdexamfetamine equivalent (mg) at a given instant across
 * all prior doses using a superimposed one-compartment Bateman model:
 *
 *   A_i(t) = (doseMg_i * ka / (ka - ke)) * (exp(-ke * t) - exp(-ka * t))
 *
 * Future doses (t < 0) contribute 0.
 */
export function activeLisdexamfetamineAt(
  doses: LisdexamfetamineDose[],
  atInstant: string | number | Date,
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS
): number {
  if (!doses || doses.length === 0) return 0;
  const targetMs = instantToMs(atInstant);
  if (isNaN(targetMs) || halfLifeHours <= 0 || tMaxHours <= 0) return 0;

  const ke = ldxEliminationRate(halfLifeHours);
  const ka = ldxAbsorptionRate(halfLifeHours, tMaxHours);

  let total = 0;
  for (const dose of doses) {
    if (!dose || !(dose.mg > 0)) continue;
    const doseMs = new Date(dose.at).getTime();
    if (isNaN(doseMs)) continue;
    const t = (targetMs - doseMs) / HOUR_MS;
    if (t <= 0) continue;
    if (Math.abs(ka - ke) < 1e-6) {
      total += dose.mg * ke * t * Math.exp(-ke * t);
    } else {
      total +=
        ((dose.mg * ka) / (ka - ke)) * (Math.exp(-ke * t) - Math.exp(-ka * t));
    }
  }
  return Number(Math.max(0, total).toFixed(2));
}

/** Projected residual active equivalent (mg) at the target bedtime instant. */
export function lisdexamfetamineAtBedtime(
  doses: LisdexamfetamineDose[],
  bedtimeInstant: string | number | Date,
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS
): number {
  return activeLisdexamfetamineAt(doses, bedtimeInstant, halfLifeHours, tMaxHours);
}

/**
 * Samples the active-equivalent curve across [fromInstant, toInstant].
 * Each dose instant is included explicitly so the curve begins rising at the
 * exact logged time rather than at the next fixed grid tick.
 */
export function lisdexamfetamineCurve(
  doses: LisdexamfetamineDose[],
  fromInstant: string | number | Date,
  toInstant: string | number | Date,
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS,
  stepMinutes: number = 10
): Array<{ t: number; mg: number }> {
  if (halfLifeHours <= 0 || tMaxHours <= 0) return [];

  const doseEdgesMs: number[] = [];
  for (const dose of doses ?? []) {
    const doseMs = new Date(dose?.at).getTime();
    if (!isNaN(doseMs)) doseEdgesMs.push(doseMs);
  }

  return curveSampleTimes(
    instantToMs(fromInstant),
    instantToMs(toInstant),
    stepMinutes,
    doseEdgesMs
  ).map((t) => ({
    t,
    mg: activeLisdexamfetamineAt(doses, t, halfLifeHours, tMaxHours),
  }));
}

/** Finds the highest sampled point on the curve within [fromInstant, toInstant]. */
export function lisdexamfetaminePeak(
  doses: LisdexamfetamineDose[],
  fromInstant: string | number | Date,
  toInstant: string | number | Date,
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS,
  stepMinutes: number = 10
): { at: number; mg: number } | null {
  const points = lisdexamfetamineCurve(
    doses,
    fromInstant,
    toInstant,
    halfLifeHours,
    tMaxHours,
    stepMinutes
  );
  if (points.length === 0) return null;
  let best = points[0]!;
  for (const point of points) {
    if (point.mg > best.mg) best = point;
  }
  return best.mg > 0 ? { at: best.t, mg: best.mg } : null;
}

/**
 * Finds the last instant after the curve rises above `thresholdMg` where it
 * drops back to or below `thresholdMg`, or null if it never exceeds it within
 * the search window. Scans forward up to 72 h past the last dose at 5-minute
 * resolution and linearly interpolates the crossing instant.
 */
export function lisdexamfetamineThresholdCrossingTime(
  doses: LisdexamfetamineDose[],
  halfLifeHours: number = DEFAULT_LDX_HALF_LIFE_HOURS,
  tMaxHours: number = DEFAULT_LDX_TMAX_HOURS,
  thresholdMg: number = LDX_BEDTIME_THRESHOLD_MG
): string | null {
  if (!doses || doses.length === 0) return null;
  if (halfLifeHours <= 0 || tMaxHours <= 0 || thresholdMg <= 0) return null;

  let earliestMs = Number.POSITIVE_INFINITY;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const dose of doses) {
    if (!dose || !(dose.mg > 0)) continue;
    const ms = new Date(dose.at).getTime();
    if (!isNaN(ms)) {
      if (ms < earliestMs) earliestMs = ms;
      if (ms > latestMs) latestMs = ms;
    }
  }
  if (!Number.isFinite(earliestMs) || !Number.isFinite(latestMs)) return null;

  const endMs = latestMs + LDX_LOOKBACK_HOURS * HOUR_MS;
  const stepMs = 5 * 60 * 1000;

  let prevMs = earliestMs;
  let prevMg = activeLisdexamfetamineAt(doses, prevMs, halfLifeHours, tMaxHours);
  let lastDownCrossingMs: number | null = null;
  let everAbove = prevMg > thresholdMg;

  for (let t = earliestMs + stepMs; t <= endMs; t += stepMs) {
    const mg = activeLisdexamfetamineAt(doses, t, halfLifeHours, tMaxHours);
    if (mg > thresholdMg) everAbove = true;
    if (prevMg > thresholdMg && mg <= thresholdMg) {
      const denom = prevMg - mg;
      const frac = denom > 0 ? (prevMg - thresholdMg) / denom : 0;
      lastDownCrossingMs = prevMs + frac * (t - prevMs);
    }
    prevMs = t;
    prevMg = mg;
  }

  if (!everAbove || lastDownCrossingMs === null) return null;
  return new Date(Math.round(lastDownCrossingMs)).toISOString();
}
