import { useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Pill, Moon, TrendingUp, AlertTriangle, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useActiveLisdexamfetamineQuery } from '@/hooks/Diary/useLisdexamfetamineKinetics';
import { useNowTicker } from '@/hooks/useNowTicker';
import { useTheme } from '@/contexts/ThemeContext';
import { ReferenceDot, ReferenceLine } from 'recharts';
import { KineticsChart, KineticsDoseChips } from '@/components/KineticsChart';
import { useKineticsClock } from '@/hooks/useKineticsClock';
import { formatRelativeDateTime, zonedDayBounds } from '@/utils/kineticsTime';
import {
  activeLisdexamfetamineAt,
  lisdexamfetamineCurve,
  lisdexamfetaminePeak,
  lisdexamfetamineThresholdCrossingTime,
} from '@workspace/shared';

const LDX_COLOR = '#7c3aed';

interface LisdexamfetamineCardProps {
  date: string;
}

export const LisdexamfetamineCard = ({ date }: LisdexamfetamineCardProps) => {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const { data, isLoading } = useActiveLisdexamfetamineQuery(date);
  const nowMs = useNowTicker();
  const clock = useKineticsClock();

  const bedtimeMs = data ? new Date(data.bedtime_at).getTime() : 0;

  const dayStartMs = useMemo(
    () =>
      zonedDayBounds(date, clock.timeZone)?.startMs ??
      bedtimeMs - 24 * 60 * 60 * 1000,
    [date, clock.timeZone, bedtimeMs]
  );

  // Keep the plotted window scoped to the viewed day so opening an older diary
  // date never stretches the curve to Date.now() and creates thousands of points.
  const windowMs = useMemo(() => {
    if (!data || data.doses.length === 0) return null;
    const rawEnd = bedtimeMs + 2 * 60 * 60 * 1000;
    const nowBelongsToDay = nowMs >= dayStartMs && nowMs <= rawEnd;

    const dayDoses = data.doses.filter((dose) => {
      const ms = new Date(dose.at).getTime();
      return ms >= dayStartMs && ms <= rawEnd;
    });

    const firstDoseMs =
      dayDoses.length > 0
        ? dayDoses.reduce(
            (earliest, dose) => Math.min(earliest, new Date(dose.at).getTime()),
            Number.POSITIVE_INFINITY
          )
        : dayStartMs + 8 * 60 * 60 * 1000;
    const doseStart =
      dayDoses.length > 0 ? firstDoseMs - 60 * 60 * 1000 : firstDoseMs;
    const rawStart = nowBelongsToDay ? Math.min(doseStart, nowMs) : doseStart;

    const startDate = new Date(rawStart);
    const startRemainderMs =
      (startDate.getMinutes() * 60 + startDate.getSeconds()) * 1000 +
      startDate.getMilliseconds();
    const start = rawStart - startRemainderMs;

    const endDate = new Date(rawEnd);
    const endRemainderMs =
      (endDate.getMinutes() * 60 + endDate.getSeconds()) * 1000 +
      endDate.getMilliseconds();
    const end =
      endRemainderMs === 0 ? rawEnd : rawEnd + (3600 * 1000 - endRemainderMs);

    return { start, end, nowBelongsToDay };
  }, [data, bedtimeMs, nowMs, dayStartMs]);

  const referenceMs =
    windowMs && !windowMs.nowBelongsToDay ? windowMs.end : nowMs;
  const nowIsInWindow = windowMs?.nowBelongsToDay ?? false;

  const chart = useMemo(() => {
    if (!data || !windowMs) return [];
    return lisdexamfetamineCurve(
      data.doses,
      windowMs.start,
      windowMs.end,
      data.half_life_hours,
      data.t_max_hours,
      10
    );
  }, [data, windowMs]);

  const peak = useMemo(() => {
    if (!data || !windowMs) return null;
    return lisdexamfetaminePeak(
      data.doses,
      windowMs.start,
      windowMs.end,
      data.half_life_hours,
      data.t_max_hours,
      10
    );
  }, [data, windowMs]);

  const crossingAt = useMemo(
    () =>
      data
        ? lisdexamfetamineThresholdCrossingTime(
            data.doses,
            data.half_life_hours,
            data.t_max_hours,
            data.threshold_mg
          )
        : null,
    [data]
  );

  const recentDoses = useMemo(() => {
    if (!data?.doses || data.doses.length === 0) return [];
    const seventyTwoHoursMs = 72 * 60 * 60 * 1000;
    const windowStart = referenceMs - seventyTwoHoursMs;
    const windowEnd = windowMs
      ? Math.min(windowMs.end, referenceMs)
      : referenceMs;
    return data.doses.filter((dose) => {
      const doseMs = new Date(dose.at).getTime();
      return doseMs >= windowStart && doseMs <= windowEnd;
    });
  }, [data, referenceMs, windowMs]);

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <Skeleton className="h-6 w-44" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (!data || data.doses.length === 0) {
    return (
      <Card className="w-full">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold">
            {t('diary.lisdexamfetamine.title', 'Lisdexamfetamine Kinetics')}
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <p className="text-sm text-muted-foreground">
            {t(
              'diary.lisdexamfetamine.empty',
              'No Venvanse / lisdexamfetamine dose logged for this day.'
            )}
          </p>
        </CardContent>
      </Card>
    );
  }

  const {
    half_life_hours,
    t_max_hours,
    target_bedtime,
    doses,
    at_bedtime_mg,
    threshold_mg,
    has_estimated_times,
  } = data;

  const currentActiveMg = activeLisdexamfetamineAt(
    doses,
    referenceMs,
    half_life_hours,
    t_max_hours
  );

  const crossingAtMs = crossingAt ? new Date(crossingAt).getTime() : null;
  const isCrossingRelevant =
    crossingAtMs !== null && crossingAtMs >= dayStartMs;

  const peakMg = chart.reduce((max, point) => Math.max(max, point.mg), 0);
  const yMax = Math.max(peakMg, threshold_mg) * 1.15;

  const relativeLabels = {
    yesterday: t('common.yesterday', 'Yesterday'),
    tomorrow: t('common.tomorrow', 'Tomorrow'),
  };

  const getBedtimeBadge = (bedtimeMg: number) => {
    if (bedtimeMg < 5) {
      return (
        <Badge
          variant="secondary"
          className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {t('diary.lisdexamfetamine.sleepImpactMinimal', 'Minimal residual')}
        </Badge>
      );
    }
    if (bedtimeMg < 10) {
      return (
        <Badge
          variant="secondary"
          className="bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"
        >
          {t('diary.lisdexamfetamine.sleepImpactLow', 'Low residual')}
        </Badge>
      );
    }
    if (bedtimeMg < threshold_mg) {
      return (
        <Badge
          variant="secondary"
          className="bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
        >
          {t('diary.lisdexamfetamine.sleepImpactModerate', 'Moderate residual')}
        </Badge>
      );
    }
    return (
      <Badge variant="destructive" className="flex items-center gap-1">
        <AlertTriangle className="w-3 h-3" />
        {t('diary.lisdexamfetamine.sleepImpactHigh', 'High residual')}
      </Badge>
    );
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
        <div className="flex items-center space-x-2">
          <Pill className="w-5 h-5 text-violet-600 dark:text-violet-400" />
          <CardTitle className="text-base font-medium">
            {t('diary.lisdexamfetamine.title', 'Lisdexamfetamine Kinetics')}
          </CardTitle>
        </div>
        {has_estimated_times && (
          <Badge
            variant="outline"
            className="text-[11px] text-muted-foreground flex items-center gap-1"
          >
            <Info className="w-3 h-3" />
            {t('diary.lisdexamfetamine.estimatedTimes', 'Estimated times')}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {/* Active Now */}
          <div className="flex flex-col p-3 rounded-lg bg-violet-50/50 dark:bg-violet-950/20 border border-violet-200/50 dark:border-violet-900/40">
            <span className="text-xs text-muted-foreground">
              {t('diary.lisdexamfetamine.activeNow', 'Estimated Active')}
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-bold text-violet-700 dark:text-violet-300">
                {currentActiveMg.toFixed(1)}
              </span>
              <span className="text-xs text-muted-foreground">mg eq</span>
            </div>
            <span className="text-[10px] text-muted-foreground mt-0.5">
              {t(
                'diary.lisdexamfetamine.modelParams',
                '{{halfLife}}h t½ · ~{{tMax}}h peak',
                { halfLife: half_life_hours, tMax: t_max_hours }
              )}
            </span>
          </div>

          {/* Estimated Peak */}
          <div className="flex flex-col p-3 rounded-lg bg-muted/40 border">
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <TrendingUp className="w-3 h-3 text-violet-500" />
              {t('diary.lisdexamfetamine.peak', 'Estimated Peak')}
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-bold">
                {peak ? peak.mg.toFixed(1) : '0.0'}
              </span>
              <span className="text-xs text-muted-foreground">mg eq</span>
            </div>
            <span className="text-[10px] text-muted-foreground mt-0.5">
              {peak
                ? formatRelativeDateTime(peak.at, date, clock, relativeLabels)
                : '—'}
            </span>
          </div>

          {/* At Bedtime */}
          <div className="flex flex-col p-3 rounded-lg bg-muted/40 border col-span-2 sm:col-span-1">
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <Moon className="w-3 h-3 text-indigo-500" />
              {t(
                'diary.lisdexamfetamine.atBedtime',
                'At Bedtime ({{target_bedtime}})',
                { target_bedtime }
              )}
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-bold">
                {at_bedtime_mg.toFixed(1)}
              </span>
              <span className="text-xs text-muted-foreground">mg eq</span>
            </div>
            <div className="mt-1">{getBedtimeBadge(at_bedtime_mg)}</div>
          </div>
        </div>

        <div className="pt-1">
          {windowMs && (
            <KineticsChart
              data={chart}
              dataKey="mg"
              window={windowMs}
              viewedDate={date}
              yMax={Math.ceil(yMax)}
              color={LDX_COLOR}
              gradientId="lisdexamfetamineFill"
              nowMs={nowIsInWindow ? nowMs : null}
              valueLabel={t(
                'diary.lisdexamfetamine.legendCurve',
                'Active equivalent'
              )}
              formatValue={(value) => `${value.toFixed(1)} mg eq`}
            >
              <ReferenceLine
                y={threshold_mg}
                stroke={isDark ? '#f87171' : '#dc2626'}
                strokeDasharray="4 4"
              />
              <ReferenceLine
                x={bedtimeMs}
                stroke={isDark ? '#818cf8' : '#6366f1'}
                strokeDasharray="2 4"
              />
              {peak && (
                <ReferenceDot
                  x={peak.at}
                  y={peak.mg}
                  r={4}
                  fill={isDark ? '#c4b5fd' : '#5b21b6'}
                  stroke={LDX_COLOR}
                  strokeWidth={1.5}
                  ifOverflow="hidden"
                />
              )}
              {doses
                .filter((dose) => {
                  const doseMs = new Date(dose.at).getTime();
                  return doseMs >= windowMs.start && doseMs <= windowMs.end;
                })
                .map((dose, idx) => {
                  const doseMs = new Date(dose.at).getTime();
                  return (
                    <ReferenceDot
                      key={`${dose.at}-${idx}`}
                      x={doseMs}
                      y={activeLisdexamfetamineAt(
                        doses,
                        doseMs,
                        half_life_hours,
                        t_max_hours
                      )}
                      r={4}
                      fill={dose.is_estimated ? 'transparent' : LDX_COLOR}
                      stroke={LDX_COLOR}
                      strokeWidth={dose.is_estimated ? 1.5 : 1}
                      strokeDasharray={dose.is_estimated ? '2 2' : '0'}
                      ifOverflow="hidden"
                    />
                  );
                })}
            </KineticsChart>
          )}

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground pt-1">
            <span className="flex items-center gap-1">
              <span className="h-[2px] w-4 rounded bg-violet-600" />
              {t('diary.lisdexamfetamine.legendCurve', 'Active equivalent')}
            </span>
            <span className="flex items-center gap-1">
              <span className="h-0 w-4 border-t-2 border-dashed border-red-600 dark:border-red-400" />
              {t('diary.lisdexamfetamine.legendThreshold', {
                defaultValue: '{{threshold}}mg bedtime threshold',
                threshold: threshold_mg,
              })}
            </span>
            <span className="flex items-center gap-1">
              <span className="h-3 w-0 border-l-2 border-dashed border-indigo-500 dark:border-indigo-400" />
              {t('diary.lisdexamfetamine.legendBedtime', {
                defaultValue: 'Bedtime {{time}}',
                time: target_bedtime,
              })}
            </span>
            <span className="flex items-center gap-1">
              <span className="h-3 w-0 border-l-2 border-slate-600 dark:border-slate-400" />
              {t('diary.lisdexamfetamine.legendNow', 'Now')}
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-violet-600" />
              {t('diary.lisdexamfetamine.legendDose', 'Logged dose')}
            </span>
            {has_estimated_times && (
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full border border-dashed border-violet-600" />
                {t('diary.lisdexamfetamine.legendEstimated', 'Assumed time')}
              </span>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground text-center mt-1">
            {isCrossingRelevant && crossingAt
              ? t('diary.lisdexamfetamine.crossingNote', {
                  defaultValue: 'Back under {{threshold}}mg eq from {{time}}',
                  threshold: threshold_mg,
                  time: formatRelativeDateTime(
                    crossingAt,
                    date,
                    clock,
                    relativeLabels
                  ),
                })
              : t('diary.lisdexamfetamine.underThreshold', {
                  defaultValue: 'Stays under {{threshold}}mg eq tonight',
                  threshold: threshold_mg,
                })}
          </p>
        </div>

        <KineticsDoseChips
          title={t(
            'diary.lisdexamfetamine.contributingDoses',
            'Recent Doses (72h)'
          )}
          doses={recentDoses.map((dose) => ({
            at: dose.at,
            label: dose.name || t('diary.lisdexamfetamine.dose', 'Dose'),
            amount: `${dose.mg}mg`,
          }))}
          viewedDate={date}
        />

        <p className="text-[10px] text-muted-foreground text-center border-t pt-2">
          {t(
            'diary.lisdexamfetamine.disclaimer',
            'Illustrative pharmacokinetic estimate (Bateman model). Not a measured blood level and not medical advice.'
          )}
        </p>
      </CardContent>
    </Card>
  );
};

export default LisdexamfetamineCard;
