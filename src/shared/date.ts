/**
 * 日期工具：格式化、严格解析与日历运算。
 * 本模块为纯函数，不依赖 Obsidian API，可单独测试。
 */

export interface OrbitDate {
  year: number;
  /** 1-12 */
  month: number;
  /** 1-31 */
  day: number;
}

const WEEKDAY_NAMES = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 判断是否为真实存在的公历日期（拒绝 2026-02-30 之类的非法日期）。 */
export function isValidDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/** 是否为闰年。 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** 某年某月的天数（month: 1-12）。 */
export function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ];
}

/** 从 Date 提取本地年月日。 */
export function toDateParts(d: Date): OrbitDate {
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

/** 今天（本地时区）。 */
export function today(): OrbitDate {
  return toDateParts(new Date());
}

/**
 * 按格式串格式化日期。支持的标记：
 * YYYY、YY、MM、M、DD、D（M/D 不补零，MM/DD 补零）。
 * 格式非法（残留无法识别的标记）时抛出错误，由调用方决定回退策略。
 */
export function formatDate(date: OrbitDate, format: string): string {
  if (!format || !format.trim()) {
    throw new Error("日期格式不能为空");
  }
  // 格式中除已知标记外不允许出现其他英文字母（中文与数字、分隔符视为字面量）
  const withoutTokens = format.replace(/YYYY|YY|MM|M|DD|D/g, "");
  if (/[A-Za-z]/.test(withoutTokens)) {
    throw new Error(`日期格式包含无法识别的标记: ${format}`);
  }
  const replacements: Array<[RegExp, string]> = [
    [/YYYY/g, String(date.year).padStart(4, "0")],
    [/YY/g, pad2(date.year % 100)],
    [/MM/g, pad2(date.month)],
    [/M/g, String(date.month)],
    [/DD/g, pad2(date.day)],
    [/D/g, String(date.day)],
  ];
  let out = format;
  for (const [re, value] of replacements) {
    out = out.replace(re, value);
  }
  return out;
}

/** 星期全名，如「星期三」。 */
export function weekdayName(date: OrbitDate): string {
  return WEEKDAY_NAMES[weekdayIndex(date)];
}

/** 星期索引，0=周日。 */
export function weekdayIndex(date: OrbitDate): number {
  return new Date(date.year, date.month - 1, date.day).getDay();
}

/** 从正则匹配结果安全提取年月日；不合法返回 null。 */
function buildDate(m: RegExpMatchArray | null): OrbitDate | null {
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return isValidDate(year, month, day) ? { year, month, day } : null;
}

const SEPARATED_DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const COMPACT_DATE = /^(\d{4})(\d{2})(\d{2})$/;

/**
 * 严格解析 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYYMMDD`。
 * 不符合约定或日历上不存在的日期一律返回 null。
 */
export function parseDate(input: string): OrbitDate | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  return buildDate(s.match(SEPARATED_DATE)) ?? buildDate(s.match(COMPACT_DATE));
}

/**
 * 从任意文本（通常是文件名或路径片段）中提取第一个严格合法的日期。
 * 只识别带明确边界的形式：2026-10-09、2026/10/9、2026.10.09、20261009、
 * 以及中文形式 2026年10月9日。普通数字不会被误认为日期。
 */
export function extractDateFromText(text: string): OrbitDate | null {
  if (typeof text !== "string" || !text) return null;

  const separated = text.match(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  const fromSeparated = buildDate(separated);
  if (fromSeparated) return fromSeparated;

  const chinese = text.match(/(?<!\d)(\d{4})年(\d{1,2})月(\d{1,2})日(?!\d)/);
  const fromChinese = buildDate(chinese);
  if (fromChinese) return fromChinese;

  const compact = text.match(/(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/);
  return buildDate(compact);
}

/** 解析 ISO 风格的日期时间字符串中的日期部分（YYYY-MM-DDTHH:mm...）。 */
export function parseDateTime(input: string): OrbitDate | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  return buildDate(m);
}

/** 转为 JS Date（本地 0 点）。 */
export function toDate(date: OrbitDate): Date {
  return new Date(date.year, date.month - 1, date.day);
}

/** 日期加减天数。 */
export function addDays(date: OrbitDate, days: number): OrbitDate {
  const d = toDate(date);
  d.setDate(d.getDate() + days);
  return toDateParts(d);
}

/** 月份加减（保证日不溢出，例如 1-31 加一月取 2 月末）。 */
export function addMonths(date: OrbitDate, months: number): OrbitDate {
  const d = new Date(date.year, date.month - 1 + months, 1);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = Math.min(date.day, daysInMonth(year, month));
  return { year, month, day };
}

/** 两个日期之间的自然日差值（a - b）。 */
export function diffDays(a: OrbitDate, b: OrbitDate): number {
  const ms = toDate(a).getTime() - toDate(b).getTime();
  return Math.round(ms / 86400000);
}

/** 比较两个日期：a<b 返回 -1，相等 0，a>b 返回 1。 */
export function compareDates(a: OrbitDate, b: OrbitDate): number {
  const keyA = a.year * 10000 + a.month * 100 + a.day;
  const keyB = b.year * 10000 + b.month * 100 + b.day;
  return keyA === keyB ? 0 : keyA < keyB ? -1 : 1;
}

/** 排序用键值：YYYYMMDD 数字。 */
export function dateKey(date: OrbitDate): number {
  return date.year * 10000 + date.month * 100 + date.day;
}

/** 日期的标准字符串形式 YYYY-MM-DD。 */
export function toIsoDate(date: OrbitDate): string {
  return `${date.year}-${pad2(date.month)}-${pad2(date.day)}`;
}
