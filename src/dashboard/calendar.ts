/**
 * 月历网格（纯逻辑部分，可单独测试）。
 */

import {
  addMonths,
  daysInMonth,
  weekdayIndex,
  type OrbitDate,
} from "../shared/date";

export interface CalendarCell {
  date: OrbitDate;
  inMonth: boolean;
  isToday: boolean;
  /** 该日期是否已有日记 */
  hasNote: boolean;
}

export interface CalendarGrid {
  year: number;
  /** 1-12 */
  month: number;
  /** 6 行 × 7 列，行 = 周，列 = 星期（周日起） */
  cells: CalendarCell[];
  weeks: CalendarCell[][];
}

/**
 * 构建月历网格（固定 6 行，含上下月补齐格子）。
 * @param hasNote 判断某日期是否已有日记
 */
export function buildMonthGrid(
  year: number,
  month: number,
  todayDate: OrbitDate,
  hasNote: (date: OrbitDate) => boolean
): CalendarGrid {
  const firstWeekday = weekdayIndex({ year, month, day: 1 });
  const totalDays = daysInMonth(year, month);
  const prev = addMonths({ year, month, day: 1 }, -1);
  const next = addMonths({ year, month, day: 1 }, 1);
  const prevDays = daysInMonth(prev.year, prev.month);

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    let date: OrbitDate;
    let inMonth = false;
    const offset = i - firstWeekday;
    if (offset < 0) {
      date = { year: prev.year, month: prev.month, day: prevDays + offset + 1 };
    } else if (offset >= totalDays) {
      date = { year: next.year, month: next.month, day: offset - totalDays + 1 };
    } else {
      date = { year, month, day: offset + 1 };
      inMonth = true;
    }
    cells.push({
      date,
      inMonth,
      isToday: isSameDay(date, todayDate),
      hasNote: hasNote(date),
    });
  }

  const weeks: CalendarCell[][] = [];
  for (let w = 0; w < 6; w++) {
    weeks.push(cells.slice(w * 7, w * 7 + 7));
  }
  return { year, month, cells, weeks };
}

export function isSameDay(a: OrbitDate, b: OrbitDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/** 星期标题（周日起）。 */
export const WEEKDAY_HEADERS = ["日", "一", "二", "三", "四", "五", "六"];
