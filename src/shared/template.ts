/**
 * 模板渲染：集中实现模板变量替换。
 * 纯函数，可单独测试。
 *
 * 支持的变量：
 *   {{date}}              完整日期（按 dateFormat 渲染，默认 YYYY-MM-DD）
 *   {{date:YYYY/MM/DD}}   指定格式的日期
 *   {{time}}              创建时的本地时间 HH:mm
 *   {{time:HH:mm:ss}}     指定格式的时间
 *   {{weekday}}           星期，如「星期三」
 *   {{year}} {{month}} {{day}}  年 / 月 / 日号
 *
 * 未知变量保持原样输出（不删除用户内容），由调用方提示。
 */

import {
  formatDate,
  isValidDate,
  weekdayName,
  type OrbitDate,
} from "./date";

export interface TemplateContext {
  date: OrbitDate;
  /** 小时 0-23 */
  hour: number;
  /** 分钟 0-59 */
  minute: number;
  /** 秒 0-59 */
  second: number;
  /** {{date}} 的默认格式 */
  dateFormat?: string;
}

export interface RenderResult {
  content: string;
  /** 渲染后仍残留的未知变量（去重） */
  unknownVariables: string[];
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatTime(ctx: TemplateContext, format: string): string {
  const replacements: Array<[RegExp, string]> = [
    [/HH/g, pad2(ctx.hour)],
    [/H/g, String(ctx.hour)],
    [/mm/g, pad2(ctx.minute)],
    [/m/g, String(ctx.minute)],
    [/ss/g, pad2(ctx.second)],
    [/s/g, String(ctx.second)],
  ];
  let out = format;
  for (const [re, value] of replacements) {
    out = out.replace(re, value);
  }
  if (/[Hms]/.test(out)) {
    throw new Error(`时间格式包含无法识别的标记: ${format}`);
  }
  return out;
}

/** 渲染模板。日期非法时抛出错误；未知变量保留原文并记录。 */
export function renderTemplate(
  template: string,
  ctx: TemplateContext
): RenderResult {
  if (!isValidDate(ctx.date.year, ctx.date.month, ctx.date.day)) {
    throw new Error("模板上下文中的日期非法");
  }
  const unknown = new Set<string>();
  const dateFormat = ctx.dateFormat && ctx.dateFormat.trim() ? ctx.dateFormat : "YYYY-MM-DD";

  const content = template.replace(
    /\{\{\s*([a-zA-Z]+)(?:\s*:\s*([^}]*?))?\s*\}\}/g,
    (whole, rawName: string, rawFormat?: string) => {
      const name = rawName.toLowerCase();
      const fmt = typeof rawFormat === "string" ? rawFormat.trim() : "";
      try {
        switch (name) {
          case "date":
            return formatDate(ctx.date, fmt || dateFormat);
          case "time":
            return formatTime(ctx, fmt || "HH:mm");
          case "weekday":
            return weekdayName(ctx.date);
          case "year":
            return String(ctx.date.year);
          case "month":
            return pad2(ctx.date.month);
          case "day":
            return pad2(ctx.date.day);
          default:
            unknown.add(whole);
            return whole;
        }
      } catch {
        // 格式串非法：保留原文，便于用户发现配置问题
        unknown.add(whole);
        return whole;
      }
    }
  );

  return { content, unknownVariables: [...unknown] };
}

/** 内置默认日记模板（用户可在设置中替换）。 */
export const DEFAULT_DAILY_TEMPLATE = `# {{date}} {{weekday}}

## 今日计划
- [ ] 

## 今日记录


## 今日总结


## 明日待办
- [ ] 
`;
