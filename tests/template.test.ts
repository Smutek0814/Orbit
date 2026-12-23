import { describe, expect, it } from "vitest";
import {
  DEFAULT_DAILY_TEMPLATE,
  renderTemplate,
  type TemplateContext,
} from "../src/shared/template";

const ctx: TemplateContext = {
  date: { year: 2026, month: 10, day: 9 },
  hour: 14,
  minute: 5,
  second: 7,
};

describe("renderTemplate", () => {
  it("渲染全部内置变量", () => {
    const { content, unknownVariables } = renderTemplate(
      "{{date}} {{weekday}} {{year}}-{{month}}-{{day}} {{time}}",
      ctx
    );
    expect(content).toBe("2026-10-09 星期五 2026-10-09 14:05");
    expect(unknownVariables).toEqual([]);
  });

  it("支持带格式的 date 与 time", () => {
    expect(renderTemplate("{{date:YYYY/MM/DD}}", ctx).content).toBe("2026/10/09");
    expect(renderTemplate("{{time:HH:mm:ss}}", ctx).content).toBe("14:05:07");
    expect(renderTemplate("{{date:YYYY年MM月DD日}}", ctx).content).toBe("2026年10月09日");
  });

  it("未知变量保留原文并记录", () => {
    const { content, unknownVariables } = renderTemplate("你好 {{foo}} {{bar:x}}", ctx);
    expect(content).toBe("你好 {{foo}} {{bar:x}}");
    expect(unknownVariables.sort()).toEqual(["{{bar:x}}", "{{foo}}"]);
  });

  it("非法格式保留原文，不抛出异常", () => {
    const { content, unknownVariables } = renderTemplate("{{date:QQ-XX}}", ctx);
    expect(content).toBe("{{date:QQ-XX}}");
    expect(unknownVariables).toEqual(["{{date:QQ-XX}}"]);
  });

  it("变量允许内部空格", () => {
    expect(renderTemplate("{{ date }}", ctx).content).toBe("2026-10-09");
  });

  it("上下文日期非法时抛出错误", () => {
    expect(() =>
      renderTemplate("{{date}}", {
        ...ctx,
        date: { year: 2026, month: 2, day: 30 },
      })
    ).toThrow();
  });

  it("内置默认模板可被自身渲染", () => {
    const { content, unknownVariables } = renderTemplate(DEFAULT_DAILY_TEMPLATE, ctx);
    expect(unknownVariables).toEqual([]);
    expect(content).toContain("2026-10-09 星期五");
    expect(content).not.toContain("{{");
  });
});
