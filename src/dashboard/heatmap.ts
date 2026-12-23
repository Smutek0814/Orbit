/**
 * GitHub 风格年度活跃度热力图（纯逻辑部分，可单独测试）。
 *
 * 统计口径：每日日记正文的可见字数（不含 Frontmatter 与 Markdown 标记）。
 * 等级阈值集中管理，由设置提供；颜色等级与提示数值始终来自同一份数据。
 */

import {
  addDays,
  dateKey,
  diffDays,
  weekdayIndex,
  type OrbitDate,
} from "../shared/date";

export interface HeatLevel {
  /** 0 = 无记录，1..4 = 活跃度等级 */
  level: 0 | 1 | 2 | 3 | 4;
  words: number;
}

export interface HeatCell {
  date: OrbitDate;
  key: number;
  /** null 表示不属于当前展示年份的占位格子 */
  level: number | null;
  words: number;
  inYear: boolean;
}

export interface HeatWeek {
  cells: HeatCell[];
}

export interface MonthLabel {
  /** 第几列（week index） */
  weekIndex: number;
  /** 1-12 */
  month: number;
}

/**
 * 根据字数与阈值计算活跃度等级。
 * 阈值语义：level1: (0, t1]；level2: (t1, t2]；level3: (t2, t3]；level4: > t3。
 * thresholds 为空时使用默认三档 [50, 200, 500]。
 */
export function levelForWords(words: number, thresholds: number[]): HeatLevel {
  const t = normalizeThresholds(thresholds);
  if (words <= 0) return { level: 0, words };
  if (words <= t[0]) return { level: 1, words };
  if (words <= t[1]) return { level: 2, words };
  if (words <= t[2]) return { level: 3, words };
  return { level: 4, words };
}

/** 规范化阈值：必须是 3 个升序非负数。 */
export function normalizeThresholds(thresholds: number[]): [number, number, number] {
  const valid = thresholds
    .filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)
    .slice(0, 3)
    .sort((a, b) => a - b);
  while (valid.length < 3) valid.push([50, 200, 500][valid.length]);
  return [valid[0], valid[1], valid[2]];
}

/**
 * 构建某一年的热力图网格：按周分列、按星期排列（列 = 周，行 = 星期几）。
 * 包含首尾补齐的跨年占位格子（inYear=false）。
 */
export function buildYearGrid(
  year: number,
  wordByDay: Map<number, number>,
  thresholds: number[]
): { weeks: HeatWeek[]; monthLabels: MonthLabel[] } {
  const firstDay: OrbitDate = { year, month: 1, day: 1 };
  const lastDay: OrbitDate = { year, month: 12, day: 31 };

  // 网格从包含 1 月 1 日的那一周的周日开始
  const startOffset = weekdayIndex(firstDay); // 0=周日
  const gridStart = addDays(firstDay, -startOffset);
  const endOffset = 6 - weekdayIndex(lastDay);
  const gridEnd = addDays(lastDay, endOffset);

  const totalDays = diffDays(gridEnd, gridStart) + 1;
  const weeks: HeatWeek[] = [];
  const monthLabels: MonthLabel[] = [];
  const seenMonths = new Set<number>();

  for (let i = 0; i < totalDays; i++) {
    const date = addDays(gridStart, i);
    const weekIndex = Math.floor(i / 7);
    if (weekIndex >= weeks.length) weeks.push({ cells: [] });

    const inYear = date.year === year;
    const key = dateKey(date);
    const words = inYear ? wordByDay.get(key) ?? 0 : 0;
    const heat = levelForWords(words, thresholds);

    weeks[weekIndex].cells.push({
      date,
      key,
      level: inYear ? heat.level : null,
      words: inYear ? words : 0,
      inYear,
    });

    if (inYear && date.day <= 7 && !seenMonths.has(date.month)) {
      seenMonths.add(date.month);
      monthLabels.push({ weekIndex, month: date.month });
    }
  }

  return { weeks, monthLabels };
}

/** 热力图提示文本：日期与字数始终一致。 */
export function describeCell(cell: HeatCell): string {
  const mm = cell.date.month < 10 ? `0${cell.date.month}` : String(cell.date.month);
  const dd = cell.date.day < 10 ? `0${cell.date.day}` : String(cell.date.day);
  const dateStr = `${cell.date.year}-${mm}-${dd}`;
  return cell.words > 0 ? `${dateStr}：${cell.words} 字` : `${dateStr}：无记录`;
}
