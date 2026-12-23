import { describe, expect, it } from "vitest";
import {
  buildYearGrid,
  describeCell,
  levelForWords,
  normalizeThresholds,
} from "../src/dashboard/heatmap";
import { parseDate } from "../src/shared/date";

describe("levelForWords", () => {
  const thresholds = [50, 200, 500];

  it("无记录与各等级边界一致", () => {
    expect(levelForWords(0, thresholds).level).toBe(0);
    expect(levelForWords(1, thresholds).level).toBe(1);
    expect(levelForWords(50, thresholds).level).toBe(1);
    expect(levelForWords(51, thresholds).level).toBe(2);
    expect(levelForWords(200, thresholds).level).toBe(2);
    expect(levelForWords(201, thresholds).level).toBe(3);
    expect(levelForWords(500, thresholds).level).toBe(3);
    expect(levelForWords(501, thresholds).level).toBe(4);
    expect(levelForWords(99999, thresholds).level).toBe(4);
  });

  it("颜色等级与提示数值来自同一份字数数据", () => {
    const words = 350;
    const level = levelForWords(words, thresholds);
    expect(level.words).toBe(words);
    expect(level.level).toBe(3);
  });
});

describe("normalizeThresholds", () => {
  it("排序并补齐到三个", () => {
    expect(normalizeThresholds([500, 50, 200])).toEqual([50, 200, 500]);
    expect(normalizeThresholds([100])).toEqual([100, 200, 500]);
    expect(normalizeThresholds([])).toEqual([50, 200, 500]);
    expect(normalizeThresholds([-1, 50, 200, 500])).toEqual([50, 200, 500]);
  });
});

describe("buildYearGrid", () => {
  it("覆盖整年 365/366 天（含跨年补齐格子）", () => {
    const { weeks } = buildYearGrid(2026, new Map(), [50, 200, 500]);
    const inYearDays = weeks
      .flatMap((w) => w.cells)
      .filter((c) => c.inYear).length;
    expect(inYearDays).toBe(365);
    expect(weeks.length).toBe(53);

    const leap = buildYearGrid(2024, new Map(), [50, 200, 500]);
    const leapDays = leap.weeks.flatMap((w) => w.cells).filter((c) => c.inYear).length;
    expect(leapDays).toBe(366);
  });

  it("每列 7 格对应星期排列（首格为周日）", () => {
    const { weeks } = buildYearGrid(2026, new Map(), [50, 200, 500]);
    for (const week of weeks) {
      expect(week.cells.length).toBe(7);
    }
    // 2026-01-01 是周四 → 网格从 2025-12-28（周日）开始
    expect(weeks[0].cells[0].date).toEqual({ year: 2025, month: 12, day: 28 });
    expect(weeks[0].cells[4].date).toEqual({ year: 2026, month: 1, day: 1 });
  });

  it("统计值与格子等级一致", () => {
    const words = new Map<number, number>([
      [20261009, 350],
      [20261010, 0],
    ]);
    const { weeks } = buildYearGrid(2026, words, [50, 200, 500]);
    const cells = weeks.flatMap((w) => w.cells);
    const c1 = cells.find((c) => c.key === 20261009)!;
    const c2 = cells.find((c) => c.key === 20261010)!;
    expect(c1.words).toBe(350);
    expect(c1.level).toBe(3);
    expect(c2.words).toBe(0);
    expect(c2.level).toBe(0);
  });

  it("月份标注出现在每月第一周", () => {
    const { monthLabels } = buildYearGrid(2026, new Map(), [50, 200, 500]);
    expect(monthLabels.length).toBe(12);
    expect(monthLabels[0].month).toBe(1);
    expect(monthLabels[11].month).toBe(12);
    for (const label of monthLabels) {
      expect(label.weekIndex).toBeGreaterThanOrEqual(0);
    }
  });

  it("跨年占位格子不参与统计", () => {
    const words = new Map<number, number>([[20260101, 100]]);
    const { weeks } = buildYearGrid(2026, words, [50, 200, 500]);
    const outside = weeks.flatMap((w) => w.cells).filter((c) => !c.inYear);
    for (const cell of outside) {
      expect(cell.level).toBeNull();
      expect(cell.words).toBe(0);
    }
  });

  it("describeCell 提示与数据一致", () => {
    const words = new Map<number, number>([[20261009, 350]]);
    const { weeks } = buildYearGrid(2026, words, [50, 200, 500]);
    const cell = weeks.flatMap((w) => w.cells).find((c) => c.key === 20261009)!;
    expect(describeCell(cell)).toBe("2026-10-09：350 字");

    const empty = weeks.flatMap((w) => w.cells).find((c) => c.key === 20261010)!;
    expect(describeCell(empty)).toBe("2026-10-10：无记录");
  });
});

describe("日记文件名的严格日期解析（parseDate）", () => {
  it("严格解析日记文件名", () => {
    expect(parseDate("2026-10-09")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(parseDate("20261009")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(parseDate("2026/1/9")).toEqual({ year: 2026, month: 1, day: 9 });
    expect(parseDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseDate("随意命名")).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate("2026-10-09-附注")).toBeNull(); // 不是纯日期文件名
  });
});
