import { listEntries } from '../models/medicationEntryRepository.js';
import { getUserPreferences } from '../models/preferenceRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  addDays,
  localDateTimeToUtc,
  activeLisdexamfetamineAt,
  lisdexamfetamineAtBedtime,
  isLisdexamfetamineName,
  DEFAULT_LDX_HALF_LIFE_HOURS,
  DEFAULT_LDX_TMAX_HOURS,
  LDX_BEDTIME_THRESHOLD_MG,
} from '@workspace/shared';
import type {
  LisdexamfetamineActiveResponse,
  LisdexamfetamineDose,
} from '@workspace/shared';

export interface LisdexamfetamineKineticsOptions {
  date: string;
  now?: string | number | Date;
}

interface RawMedicationEntryRow {
  status?: string | null;
  taken_at?: string | Date | null;
  entry_date?: string | null;
  med_name_snapshot?: string | null;
  dose_amount_snapshot?: number | string | null;
  dose_unit_snapshot?: string | null;
  strength_value_snapshot?: number | string | null;
  strength_unit_snapshot?: string | null;
  custom_fields?: Record<string, unknown> | null;
}

const NAME_MG_REGEX = /(\d+(?:[.,]\d+)?)\s*mg\b/i;

function normalizeUnit(unit: string | null | undefined): string {
  return (unit ?? '').trim().toLowerCase();
}

/**
 * Extracts the lisdexamfetamine dose in mg from a medication entry snapshot.
 * Handles direct mg/mcg dose units, unit × strength (e.g. 1 capsule × 50 mg),
 * and falls back to parsing e.g. "Venvanse 50mg" from the medication name.
 */
export function resolveEntryDoseMg(entry: RawMedicationEntryRow): number | null {
  const doseAmount = Number(entry.dose_amount_snapshot);
  const doseUnit = normalizeUnit(entry.dose_unit_snapshot);
  const strengthVal = Number(entry.strength_value_snapshot);
  const strengthUnit = normalizeUnit(entry.strength_unit_snapshot);

  if (doseUnit === 'mg' && Number.isFinite(doseAmount) && doseAmount > 0) {
    return Number(doseAmount.toFixed(2));
  }
  if (
    (doseUnit === 'mcg' || doseUnit === 'µg' || doseUnit === 'ug') &&
    Number.isFinite(doseAmount) &&
    doseAmount > 0
  ) {
    return Number((doseAmount / 1000).toFixed(3));
  }
  if (strengthUnit === 'mg' && Number.isFinite(strengthVal) && strengthVal > 0) {
    const count = Number.isFinite(doseAmount) && doseAmount > 0 ? doseAmount : 1;
    return Number((strengthVal * count).toFixed(2));
  }
  if (
    (strengthUnit === 'mcg' || strengthUnit === 'µg' || strengthUnit === 'ug') &&
    Number.isFinite(strengthVal) &&
    strengthVal > 0
  ) {
    const count = Number.isFinite(doseAmount) && doseAmount > 0 ? doseAmount : 1;
    return Number(((strengthVal / 1000) * count).toFixed(3));
  }

  const nameMatch = (entry.med_name_snapshot ?? '').match(NAME_MG_REGEX);
  if (nameMatch?.[1]) {
    const parsed = Number(nameMatch[1].replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      const count =
        Number.isFinite(doseAmount) && doseAmount > 0 && doseAmount <= 10
          ? doseAmount
          : 1;
      return Number((parsed * count).toFixed(2));
    }
  }

  return null;
}

function hasAssumedTime(entry: RawMedicationEntryRow): boolean {
  const assumed = entry.custom_fields?.assumed_taken_at;
  if (typeof assumed !== 'string' || !entry.taken_at) return false;
  return new Date(assumed).getTime() === new Date(entry.taken_at).getTime();
}

export async function getActiveLisdexamfetamineKinetics(
  userId: string,
  options: LisdexamfetamineKineticsOptions
): Promise<LisdexamfetamineActiveResponse> {
  const { date, now = new Date() } = options;

  const [tz, prefs] = await Promise.all([
    loadUserTimezone(userId),
    getUserPreferences(userId),
  ]);

  const halfLifeHours = DEFAULT_LDX_HALF_LIFE_HOURS;
  const tMaxHours = DEFAULT_LDX_TMAX_HOURS;
  const targetBedtime =
    typeof prefs?.target_bedtime === 'string' && prefs.target_bedtime
      ? prefs.target_bedtime.slice(0, 5)
      : '22:30';

  const [bedtimeHourStr] = targetBedtime.split(':');
  const bedtimeHour = parseInt(bedtimeHourStr ?? '22', 10);
  const bedtimeCalendarDate =
    !isNaN(bedtimeHour) && bedtimeHour < 12 ? addDays(date, 1) : date;
  const bedtimeDate = localDateTimeToUtc(
    `${bedtimeCalendarDate}T${targetBedtime}`,
    tz
  );
  const bedtimeAt = bedtimeDate.toISOString();

  // 72h lookback window (~7 half-lives at 10h)
  const startDate = addDays(date, -3);
  const endDate = bedtimeCalendarDate;

  const rawEntries = (await listEntries(userId, {
    fromDate: startDate,
    toDate: endDate,
  })) as RawMedicationEntryRow[];

  const windowEndMs = bedtimeDate.getTime() + 2 * 60 * 60 * 1000;
  let hasEstimatedTimes = false;
  const doses: LisdexamfetamineDose[] = [];

  for (const entry of rawEntries) {
    if (entry.status !== 'taken') continue;
    if (!isLisdexamfetamineName(entry.med_name_snapshot)) continue;
    if (!entry.taken_at) continue;

    const doseMg = resolveEntryDoseMg(entry);
    if (doseMg === null || doseMg <= 0) continue;

    const atDate = new Date(entry.taken_at);
    const atMs = atDate.getTime();
    if (isNaN(atMs) || atMs > windowEndMs) continue;

    const isEstimated = hasAssumedTime(entry);
    if (isEstimated) hasEstimatedTimes = true;

    doses.push({
      at: atDate.toISOString(),
      mg: doseMg,
      name: entry.med_name_snapshot ?? undefined,
      is_estimated: isEstimated,
    });
  }

  doses.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const activeMgNow = activeLisdexamfetamineAt(
    doses,
    now,
    halfLifeHours,
    tMaxHours
  );
  const atBedtimeMg = lisdexamfetamineAtBedtime(
    doses,
    bedtimeAt,
    halfLifeHours,
    tMaxHours
  );

  return {
    half_life_hours: halfLifeHours,
    t_max_hours: tMaxHours,
    target_bedtime: targetBedtime,
    bedtime_at: bedtimeAt,
    doses,
    active_mg_now: activeMgNow,
    at_bedtime_mg: atBedtimeMg,
    threshold_mg: LDX_BEDTIME_THRESHOLD_MG,
    has_estimated_times: hasEstimatedTimes,
  };
}

export default {
  getActiveLisdexamfetamineKinetics,
  resolveEntryDoseMg,
};
