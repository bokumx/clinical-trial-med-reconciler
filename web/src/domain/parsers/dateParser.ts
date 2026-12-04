/**
 * Strict ISO-8601, partial date, Excel slash date, and Taiwan ROC date (115/03/01) parser.
 */

/** Strict calendar validation (prevents JS Date.UTC rollover & trailing garbage). */
export function parseIsoDate(dateStr: string): Date {
  const s = (dateStr || "").trim().toUpperCase();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y < 1900 || y > 2100) return new Date(NaN);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) {
      return dt;
    }
    return new Date(NaN);
  }
  return new Date(NaN);
}

/**
 * Parse full or ISO-8601 partial date ('2020', '2020-04', '2020-UNK-UNK', '2020-04-UNK'),
 * plus Taiwan Excel slash dates ('2026/3/1') and ROC dates ('115/03/01' -> '2026-03-01').
 */
export function parsePartialOrFullDate(rawStr: string): {
  anchorDt: Date;
  isoDisplay: string;
  isPartial: boolean;
} {
  let s = (rawStr || "").trim().toUpperCase();
  const rocMatch = s.match(/^(\d{2,3})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (rocMatch) {
    const rocY = Number(rocMatch[1]);
    if (rocY >= 50 && rocY <= 200) {
      s = `${rocY + 1911}-${rocMatch[2].padStart(2, "0")}-${rocMatch[3].padStart(2, "0")}`;
    }
  } else {
    const flexFull = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
    if (flexFull) {
      s = `${flexFull[1]}-${flexFull[2].padStart(2, "0")}-${flexFull[3].padStart(2, "0")}`;
    }
  }

  const full = parseIsoDate(s);
  if (!Number.isNaN(full.getTime())) {
    return { anchorDt: full, isoDisplay: formatIsoDate(full), isPartial: false };
  }

  const ym = s.match(/^(\d{4})[\/\-](\d{1,2})(?:-UNK)?$/);
  if (ym) {
    const y = Number(ym[1]);
    const mo = Number(ym[2]);
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12) {
      const moStr = String(mo).padStart(2, "0");
      return {
        anchorDt: new Date(Date.UTC(y, mo - 1, 1)),
        isoDisplay: `${ym[1]}-${moStr}`,
        isPartial: true,
      };
    }
  }

  const yr = s.match(/^(\d{4})(?:-UNK(?:-UNK)?)?$/);
  if (yr) {
    const y = Number(yr[1]);
    if (y >= 1900 && y <= 2100) {
      return {
        anchorDt: new Date(Date.UTC(y, 0, 1)),
        isoDisplay: yr[1],
        isPartial: true,
      };
    }
  }

  return { anchorDt: new Date(NaN), isoDisplay: "", isPartial: false };
}

export function formatIsoDate(dt: Date): string {
  if (Number.isNaN(dt.getTime())) return "";
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(dt: Date, days: number): Date {
  return new Date(dt.getTime() + days * 86400000);
}

export function diffDays(endDt: Date, startDt: Date): number {
  return Math.round((endDt.getTime() - startDt.getTime()) / 86400000);
}
