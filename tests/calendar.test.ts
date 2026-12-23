import { describe, expect, it } from "vitest";
import { buildMonthGrid, isSameDay } from "../src/dashboard/calendar";
import { normalizeSettings, DEFAULT_SETTINGS } from "../src/settings/types";

describe("buildMonthGrid", () => {
  const today = { year: 2026, month: 10, day: 9 };

  it("6 行 × 7 列，含上下月补齐", () => {
    const grid = buildMonthGrid(2026, 10, today, () => false);
    expect(grid.cells.length).toBe(42);
    expect(grid.weeks.length).toBe(6);
    for (const week of grid.weeks) expect(week.length).toBe(7);
  });

  it("正确处理月份天数", () => {
    const grid = buildMonthGrid(2026, 10, today, () => false);
    const inMonthDays = grid.cells.filter((c) => c.inMonth);
    expect(inMonthDays.length).toBe(31);
    expect(inMonthDays[0].date.day).toBe(1);
    expect(inMonthDays[30].date.day).toBe(31);
  });

  it("闰年 2 月 29 天", () => {
    const grid = buildMonthGrid(2024, 2, today, () => false);
    const inMonthDays = grid.cells.filter((c) => c.inMonth);
    expect(inMonthDays.length).toBe(29);
    expect(inMonthDays[28].date.day).toBe(29);
  });

  it("平年 2 月 28 天", () => {
    const grid = buildMonthGrid(2026, 2, today, () => false);
    expect(grid.cells.filter((c) => c.inMonth).length).toBe(28);
  });

  it("12 月跨年补齐与 1 月跨年补齐", () => {
    const dec = buildMonthGrid(2026, 12, today, () => false);
    const outsideNext = dec.cells.filter(
      (c) => !c.inMonth && c.date.year === 2027
    );
    expect(outsideNext.length).toBeGreaterThan(0);

    const jan = buildMonthGrid(2027, 1, today, () => false);
    const outsidePrev = jan.cells.filter(
      (c) => !c.inMonth && c.date.year === 2026
    );
    expect(outsidePrev.length).toBeGreaterThan(0);
  });

  it("星期排列：1 日所在列与实际星期一致", () => {
    // 2026-10-01 是周四（index 4）
    const grid = buildMonthGrid(2026, 10, today, () => false);
    expect(grid.weeks[0][4].date).toEqual({ year: 2026, month: 10, day: 1 });
  });

  it("今日标记与日记标记来自真实数据", () => {
    const grid = buildMonthGrid(2026, 10, today, (d) => d.day === 9);
    const todayCell = grid.cells.find((c) => c.isToday);
    expect(todayCell?.date).toEqual({ year: 2026, month: 10, day: 9 });
    const noteCells = grid.cells.filter((c) => c.hasNote);
    expect(noteCells.length).toBeGreaterThan(0);
    for (const cell of noteCells) expect(cell.date.day).toBe(9);
  });

  it("2026 年 2 月从周日开始（2 月 1 日是周日）", () => {
    const grid = buildMonthGrid(2026, 2, today, () => false);
    expect(grid.weeks[0][0].date).toEqual({ year: 2026, month: 2, day: 1 });
  });
});

describe("isSameDay", () => {
  it("同日判定", () => {
    expect(isSameDay({ year: 2026, month: 1, day: 1 }, { year: 2026, month: 1, day: 1 })).toBe(true);
    expect(isSameDay({ year: 2026, month: 1, day: 1 }, { year: 2026, month: 1, day: 2 })).toBe(false);
  });
});

describe("normalizeSettings", () => {
  it("空输入返回默认值", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("垃圾数据")).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(42)).toEqual(DEFAULT_SETTINGS);
  });

  it("合并部分设置并忽略非法字段", () => {
    const result = normalizeSettings({
      dailyNotes: { folder: "MyDaily", autoOpen: "不是布尔" },
      dashboard: { heatmapThresholds: [300, 100, "x", 200, -5] },
      gitSync: { remoteUrl: "https://github.com/u/r.git", lastSyncTime: 123 },
    });
    expect(result.dailyNotes.folder).toBe("MyDaily");
    expect(result.dailyNotes.autoOpen).toBe(DEFAULT_SETTINGS.dailyNotes.autoOpen);
    expect(result.dashboard.heatmapThresholds).toEqual([100, 200, 300]);
    expect(result.gitSync.remoteUrl).toBe("https://github.com/u/r.git");
    expect(result.gitSync.lastSyncTime).toBe("");
    // 未提供的分组保持默认
    expect(result.dailyNotes.filenameFormat).toBe(DEFAULT_SETTINGS.dailyNotes.filenameFormat);
  });

  it("旧版本配置（缺新字段）兼容", () => {
    const result = normalizeSettings({
      dailyNotes: { folder: "Old" },
    });
    expect(result.dailyNotes.folder).toBe("Old");
    expect(result.dailyNotes.filenameFormat).toBe("YYYY-MM-DD");
    expect(result.gitSync.excludePatterns.length).toBeGreaterThan(0);
  });

  it("非法阈值数组回退默认", () => {
    const result = normalizeSettings({ dashboard: { heatmapThresholds: [] } });
    expect(result.dashboard.heatmapThresholds).toEqual(
      DEFAULT_SETTINGS.dashboard.heatmapThresholds
    );
    const result2 = normalizeSettings({ dashboard: { heatmapThresholds: "abc" } });
    expect(result2.dashboard.heatmapThresholds).toEqual(
      DEFAULT_SETTINGS.dashboard.heatmapThresholds
    );
  });
});
