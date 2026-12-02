import React, { useMemo } from "react";
import {
  NormalizedOrder,
  ReconciliationAnomaly,
  addDays,
  diffDays,
  formatIsoDate,
  parseIsoDate,
} from "../engine/reconciler";
import { Lang, TRANSLATIONS } from "../i18n/translations";

interface Props {
  orders: NormalizedOrder[];
  anomalies: ReconciliationAnomaly[];
  trialDay1: string;
  lang: Lang;
  selectedAnomalyId: string | null;
  onSelectAnomaly: (id: string | null) => void;
}

export const MedicationTimeline: React.FC<Props> = ({
  orders,
  anomalies,
  trialDay1,
  lang,
  selectedAnomalyId,
  onSelectAnomaly,
}) => {
  const t = TRANSLATIONS[lang];

  const { groups, minDt, totalDays, ticks, day1Pct } = useMemo(() => {
    if (orders.length === 0) {
      const today = parseIsoDate(trialDay1 || "2026-03-01");
      return {
        groups: [],
        minDt: today,
        totalDays: 30,
        ticks: [] as Array<{ label: string; pct: number }>,
        day1Pct: null as number | null,
      };
    }

    const isCarryoverSuperseded = (
      anm: ReconciliationAnomaly,
      allAnoms: ReconciliationAnomaly[]
    ) => {
      if (!anm.carryover_end_date) return true;
      return allAnoms.some(
        (other) =>
          other.cmdecod === anm.cmdecod &&
          other.type === "DOSE_TITRATION" &&
          other.overlap_start_date >= anm.overlap_start_date &&
          other.overlap_start_date <= anm.carryover_end_date!
      );
    };

    const allDates: Date[] = [];
    for (const o of orders) {
      allDates.push(parseIsoDate(o.start_date));
      allDates.push(parseIsoDate(o.end_date));
    }
    for (const a of anomalies) {
      if (a.carryover_end_date && !isCarryoverSuperseded(a, anomalies)) {
        allDates.push(parseIsoDate(a.carryover_end_date));
      }
    }
    if (trialDay1) {
      allDates.push(parseIsoDate(trialDay1));
    }

    const minTime = Math.min(...allDates.map((d) => d.getTime()));
    const maxTime = Math.max(...allDates.map((d) => d.getTime()));
    const minDate = addDays(new Date(minTime), -2);
    const maxDate = addDays(new Date(maxTime), 3);
    const span = Math.max(diffDays(maxDate, minDate) + 1, 10);
    const showYear =
      span > 365 || minDate.getUTCFullYear() !== maxDate.getUTCFullYear();

    const groupedMap = new Map<string, NormalizedOrder[]>();
    for (const o of orders) {
      const arr = groupedMap.get(o.cmdecod) || [];
      arr.push(o);
      groupedMap.set(o.cmdecod, arr);
    }

    const tickCount = 5;
    const tickArr: Array<{ label: string; pct: number }> = [];
    for (let i = 0; i <= tickCount; i++) {
      const offset = Math.round((span * i) / tickCount);
      const dt = addDays(minDate, offset);
      tickArr.push({
        label: showYear ? formatIsoDate(dt) : formatIsoDate(dt).slice(5),
        pct: (offset / span) * 100,
      });
    }

    let d1Pct: number | null = null;
    if (trialDay1) {
      const d1 = parseIsoDate(trialDay1);
      const off = diffDays(d1, minDate);
      if (off >= 0 && off <= span) {
        d1Pct = (off / span) * 100;
      }
    }

    return {
      groups: Array.from(groupedMap.entries()),
      minDt: minDate,
      totalDays: span,
      ticks: tickArr,
      day1Pct: d1Pct,
    };
  }, [orders, anomalies, trialDay1]);

  const toPct = (dateStr: string) => {
    const off = diffDays(parseIsoDate(dateStr), minDt);
    return Math.max(0, Math.min(100, (off / totalDays) * 100));
  };

  const widthPct = (startStr: string, endStr: string) => {
    const d = Math.max(diffDays(parseIsoDate(endStr), parseIsoDate(startStr)) + 1, 1);
    return Math.max(1.4, (d / totalDays) * 100);
  };

  const barColor = (setting: string, isPrn: boolean, isStat: boolean) => {
    if (isStat) return "bg-violet-600";
    if (isPrn) return "bg-slate-400";
    if (setting === "ER") return "bg-rose-600";
    if (setting === "WARD" || setting === "ICU") return "bg-slate-800";
    return "bg-blue-600";
  };

  return (
    <div className="border-t border-b border-slate-200 py-5">
      {/* Header & Minimal Legend */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-900">{t.timelineTitle}</h3>
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 bg-rose-600" />
            {t.timelineLegendEr}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 bg-slate-800" />
            {t.timelineLegendWard}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 bg-blue-600" />
            {t.timelineLegendOpd}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 bg-violet-600" />
            {t.timelineLegendStat}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3 border border-red-400 bg-red-100" />
            {t.timelineLegendConflict}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 border border-dashed border-amber-500 bg-amber-50" />
            {t.timelineLegendCarryover}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-px border-l border-dashed border-slate-900" />
            {t.timelineLegendDay1}
          </span>
        </div>
      </div>

      {/* Date Axis aligned with Right Track */}
      <div className="mb-2 flex items-center">
        <div className="w-64 shrink-0 pr-4 text-[11px] font-medium text-slate-400 sm:w-80">
          {lang === "zh" ? "成分 / 醫囑來源與處方區間" : "Ingredient / Order & Dates"}
        </div>
        <div className="relative h-5 flex-1 border-b border-slate-200">
          {ticks.map((tk, i) => (
            <div
              key={i}
              className={`absolute top-0 whitespace-nowrap font-mono text-[11px] text-slate-500 ${
                i === 0
                  ? "translate-x-0"
                  : i === ticks.length - 1
                  ? "-translate-x-full"
                  : "-translate-x-1/2"
              }`}
              style={{ left: `${tk.pct}%` }}
            >
              {tk.label}
            </div>
          ))}
        </div>
      </div>

      {/* Clean Grouped Rows: One Dedicated Track per Order (Zero Text Truncation) */}
      <div className="divide-y divide-slate-200">
        {groups.map(([cmdecod, groupOrders]) => {
          const groupAnoms = anomalies.filter((a) => a.cmdecod === cmdecod);
          const atc = groupOrders[0]?.atc_code || "";
          const activeCarryoverAnoms = groupAnoms.filter(
            (a) =>
              Boolean(a.carryover_end_date) &&
              !groupAnoms.some(
                (other) =>
                  other.type === "DOSE_TITRATION" &&
                  other.overlap_start_date >= a.overlap_start_date &&
                  other.overlap_start_date <= a.carryover_end_date!
              )
          );
          const hasCarryover = activeCarryoverAnoms.length > 0;

          return (
            <div key={cmdecod} className="py-3">
              {/* Group Header */}
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-bold tracking-wide text-slate-900">
                    {cmdecod}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    ATC {atc}
                  </span>
                </div>
                {groupAnoms.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {groupAnoms.map((anm) => (
                      <button
                        type="button"
                        key={anm.anomaly_id}
                        onClick={() =>
                          onSelectAnomaly(
                            selectedAnomalyId === anm.anomaly_id ? null : anm.anomaly_id
                          )
                        }
                        className={`text-[11px] font-medium underline-offset-2 hover:underline ${
                          anm.severity === "high"
                            ? "text-red-700"
                            : anm.severity === "medium"
                            ? "text-amber-700"
                            : "text-slate-600"
                        }`}
                      >
                        {lang === "zh"
                          ? `重疊 ${anm.overlap_days} 天（${anm.overlap_start_date.slice(5)}~${anm.overlap_end_date.slice(5)}）`
                          : `Overlap ${anm.overlap_days}d (${anm.overlap_start_date.slice(5)}~${anm.overlap_end_date.slice(5)})`}
                        {anm.carryover_end_date &&
                        activeCarryoverAnoms.some((c) => c.anomaly_id === anm.anomaly_id)
                          ? ` · +${anm.leftover_days}d → ${anm.carryover_end_date.slice(5)}`
                          : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Order Sub-Rows */}
              <div className="relative">
                {/* Continuous Background Vertical Guides + Overlap Band + Trial Day 1 */}
                <div className="pointer-events-none absolute top-0 bottom-0 left-64 right-0 sm:left-80">
                  {ticks.map((tk, i) => (
                    <div
                      key={i}
                      className="absolute top-0 bottom-0 border-l border-slate-100"
                      style={{ left: `${tk.pct}%` }}
                    />
                  ))}
                  {day1Pct !== null && (
                    <div
                      className="absolute top-0 bottom-0 z-10 border-l border-dashed border-slate-700"
                      style={{ left: `${day1Pct}%` }}
                      title={`Trial Day 1: ${trialDay1}`}
                    />
                  )}
                  {groupAnoms.map((anm) => {
                    const left = toPct(anm.overlap_start_date);
                    const w = widthPct(anm.overlap_start_date, anm.overlap_end_date);
                    const isSel = selectedAnomalyId === anm.anomaly_id;
                    return (
                      <div
                        key={`band-${anm.anomaly_id}`}
                        className={`absolute top-0 bottom-0 border-x ${
                          isSel
                            ? "border-red-500 bg-red-100/80"
                            : "border-red-300/80 bg-red-50/80"
                        }`}
                        style={{ left: `${left}%`, width: `${w}%` }}
                      />
                    );
                  })}
                </div>

                {/* Individual Order Tracks */}
                <div className="space-y-1.5">
                  {groupOrders.map((ord) => {
                    const left = toPct(ord.start_date);
                    const w = widthPct(ord.start_date, ord.end_date);
                    const unitLabel = ord.prescriber_dept || ord.care_setting;
                    return (
                      <div key={ord.order_id} className="flex items-center">
                        {/* Clean Left Label (Full readable text, zero truncation inside bars) */}
                        <div className="w-64 shrink-0 pr-4 text-[11px] leading-snug sm:w-80">
                          <span className="font-semibold text-slate-800">{ord.cmtrt}</span>
                          <span className="ml-1.5 text-slate-500">
                            {ord.dose_raw} {ord.frequency_raw}
                          </span>
                          <div className="font-mono text-[10px] text-slate-500">
                            {unitLabel} · {ord.start_date.slice(5)}~{ord.end_date.slice(5)} ({ord.days_supply}d)
                          </div>
                        </div>

                        {/* Pure Geometric Track Bar */}
                        <div className="relative h-5 flex-1">
                          <div
                            className={`absolute top-1.5 z-10 h-2.5 rounded-sm ${barColor(
                              ord.care_setting,
                              ord.is_prn,
                              ord.is_stat
                            )}`}
                            style={{ left: `${left}%`, width: `${w}%` }}
                            title={`${ord.order_id} | ${ord.cmtrt} (${ord.dose_raw} ${ord.frequency_raw} ${ord.route}) | ${unitLabel} | ${ord.start_date} ~ ${ord.end_date}`}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {/* Optional Clean Carry-over Track Row (suppressed if a subsequent DOSE_TITRATION truncated the old regimen) */}
                  {hasCarryover &&
                    activeCarryoverAnoms
                      .map((anm) => {
                        const targetOrdEnd =
                          anm.order_spans?.[1]?.end_date ||
                          groupOrders.find((o) => o.order_id === anm.order_ids[1])?.end_date ||
                          groupOrders[groupOrders.length - 1].end_date;
                        const extStart = formatIsoDate(addDays(parseIsoDate(targetOrdEnd), 1));
                        if (!extStart || extStart > anm.carryover_end_date!) return null;
                        const left = toPct(extStart);
                        const w = widthPct(extStart, anm.carryover_end_date!);
                        return (
                          <div key={`carry-row-${anm.anomaly_id}`} className="flex items-center">
                            <div className="w-64 shrink-0 pr-4 text-[11px] text-amber-800 sm:w-80">
                              {lang === "zh"
                                ? `提早領藥順延參考（+${anm.leftover_days} 天至 ${anm.carryover_end_date!.slice(5)}）`
                                : `Estimated carry-over (+${anm.leftover_days}d to ${anm.carryover_end_date!.slice(5)})`}
                            </div>
                            <div className="relative h-5 flex-1">
                              <div
                                className="absolute top-1.5 z-10 h-2.5 rounded-sm border border-dashed border-amber-600 bg-amber-100"
                                style={{ left: `${left}%`, width: `${w}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
