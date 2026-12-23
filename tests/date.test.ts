import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  compareDates,
  daysInMonth,
  diffDays,
  extractDateFromText,
  formatDate,
  isLeapYear,
  isValidDate,
  parseDate,
  parseDateTime,
  toIsoDate,
  weekdayName,
} from "../src/shared/date";

describe("isValidDate", () => {
  it("接受真实存在的日期", () => {
    expect(isValidDate(2026, 10, 9)).toBe(true);
    expect(isValidDate(2024, 2, 29)).toBe(true); // 闰年
  });

  it("拒绝不存在的日期", () => {
    expect(isValidDate(2026, 2, 30)).toBe(false);
    expect(isValidDate(2023, 2, 29)).toBe(false); // 平年
    expect(isValidDate(2026, 13, 1)).toBe(false);
    expect(isValidDate(2026, 0, 1)).toBe(false);
    expect(isValidDate(2026, 1, 0)).toBe(false);
    expect(isValidDate(2026.5 as number, 1, 1)).toBe(false);
  });
});

describe("isLeapYear / daysInMonth", () => {
  it("闰年规则", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2023)).toBe(false);
  });

  it("每月天数", () => {
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
  });
});

describe("formatDate", () => {
  it("支持全部标记", () => {
    expect(formatDate({ year: 2026, month: 10, day: 9 }, "YYYY-MM-DD")).toBe("2026-10-09");
    expect(formatDate({ year: 2026, month: 10, day: 9 }, "YYYY年MM月DD日")).toBe("2026年10月09日");
    expect(formatDate({ year: 2026, month: 3, day: 5 }, "YY/M/D")).toBe("26/3/5");
    expect(formatDate({ year: 2026, month: 10, day: 9 }, "YYYY/MM")).toBe("2026/10");
    expect(formatDate({ year: 2026, month: 10, day: 9 }, "YYYY-MM")).toBe("2026-10");
  });

  it("拒绝非法格式", () => {
    expect(() => formatDate({ year: 2026, month: 1, day: 1 }, "YYYY-QQ")).toThrow();
    expect(() => formatDate({ year: 2026, month: 1, day: 1 }, "")).toThrow();
  });
});

describe("parseDate（严格校验）", () => {
  it("解析合法格式", () => {
    expect(parseDate("2026-10-09")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(parseDate("2026/1/5")).toEqual({ year: 2026, month: 1, day: 5 });
    expect(parseDate("2026.12.31")).toEqual({ year: 2026, month: 12, day: 31 });
    expect(parseDate("20261009")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(parseDate("20261009".trim())).toEqual({ year: 2026, month: 10, day: 9 });
  });

  it("拒绝非法日期与普通数字", () => {
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseDate("20260230")).toBeNull();
    expect(parseDate("20261301")).toBeNull();
    expect(parseDate("12345678")).toBeNull(); // 月 56 非法
    expect(parseDate("2026")).toBeNull();
    expect(parseDate("hello")).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate("2026-10")).toBeNull();
  });
});

describe("extractDateFromText", () => {
  it("从文件名提取日期", () => {
    expect(extractDateFromText("2026-10-09-函数图像")).toEqual({
      year: 2026,
      month: 10,
      day: 9,
    });
    expect(extractDateFromText("笔记2026.10.09版本")).toEqual({
      year: 2026,
      month: 10,
      day: 9,
    });
    expect(extractDateFromText("2026年10月9日单词")).toEqual({
      year: 2026,
      month: 10,
      day: 9,
    });
  });

  it("不会把普通数字误认为日期", () => {
    expect(extractDateFromText("2026")).toBeNull();
    expect(extractDateFromText("12345678")).toBeNull();
    expect(extractDateFromText("版本2.0.1")).toBeNull();
    expect(extractDateFromText("第12章")).toBeNull();
    expect(extractDateFromText("2026-13-45")).toBeNull();
    expect(extractDateFromText("")).toBeNull();
  });

  it("紧凑格式带边界校验", () => {
    expect(extractDateFromText("20261009")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(extractDateFromText("2026100911")).toBeNull(); // 10 位数字不算日期
  });
});

describe("parseDateTime", () => {
  it("提取 ISO 时间中的日期部分", () => {
    expect(parseDateTime("2026-10-09T15:30:00")).toEqual({
      year: 2026,
      month: 10,
      day: 9,
    });
    expect(parseDateTime("2026-10-09 15:30")).toEqual({
      year: 2026,
      month: 10,
      day: 9,
    });
    expect(parseDateTime("2026-10-09")).toEqual({ year: 2026, month: 10, day: 9 });
    expect(parseDateTime("15:30:00")).toBeNull();
    expect(parseDateTime("2026-02-30T00:00")).toBeNull();
  });
});

describe("日期运算", () => {
  it("addDays 处理跨月跨年", () => {
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
    expect(addDays({ year: 2026, month: 1, day: 1 }, -1)).toEqual({
      year: 2025,
      month: 12,
      day: 31,
    });
  });

  it("addMonths 处理月末溢出与闰年", () => {
    expect(addMonths({ year: 2026, month: 1, day: 31 }, 1)).toEqual({
      year: 2026,
      month: 2,
      day: 28,
    });
    expect(addMonths({ year: 2024, month: 1, day: 31 }, 1)).toEqual({
      year: 2024,
      month: 2,
      day: 29,
    });
    expect(addMonths({ year: 2026, month: 12, day: 1 }, 1)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
  });

  it("diffDays 与 compareDates", () => {
    expect(diffDays({ year: 2026, month: 1, day: 2 }, { year: 2026, month: 1, day: 1 })).toBe(1);
    expect(compareDates({ year: 2026, month: 1, day: 1 }, { year: 2025, month: 12, day: 31 })).toBe(1);
    expect(compareDates({ year: 2026, month: 1, day: 1 }, { year: 2026, month: 1, day: 1 })).toBe(0);
    expect(compareDates({ year: 2025, month: 12, day: 31 }, { year: 2026, month: 1, day: 1 })).toBe(-1);
  });

  it("星期与 ISO 格式", () => {
    // 2026-10-09 是星期五
    expect(weekdayName({ year: 2026, month: 10, day: 9 })).toBe("星期五");
    expect(toIsoDate({ year: 2026, month: 1, day: 5 })).toBe("2026-01-05");
  });
});
