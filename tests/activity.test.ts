import { describe, expect, it } from "vitest";
import { normalizeActivityHistory, recordActivity, seedActivity, activityCounts, renameActivityPath } from "../src/dashboard/activity";
import { normalizeSettings } from "../src/settings/types";

describe("全库记录活跃度", () => {
  it("同日同一笔记去重，不同日期保留历史", () => {
    const history = {};
    recordActivity(history, "学习/数学.md", "2026-10-11");
    recordActivity(history, "学习/数学.md", "2026-10-11");
    recordActivity(history, "学习/数学.md", "2026-10-12");
    expect(activityCounts(history, 2026).get(20261011)).toBe(1);
    expect(activityCounts(history, 2026).get(20261012)).toBe(1);
    expect(activityCounts(history, 2025).size).toBe(0);
  });
  it("初始化仅补创建日与最后修改日，不覆盖已有编辑历史", () => {
    const history = { "2026-10-10": ["学习/数学.md"] };
    seedActivity(history, [{ path: "学习/数学.md", ctime: new Date(2026, 9, 9).getTime(), mtime: new Date(2026, 9, 11).getTime() }]);
    expect([...activityCounts(history, 2026).keys()].sort()).toEqual([20261009, 20261010, 20261011]);
  });
  it("重命名保留历史并消除目标路径重复", () => {
    const history = { "2026-10-11": ["学习/旧.md", "学习/新.md"] };
    renameActivityPath(history, "学习/旧.md", "学习/新.md");
    expect(history["2026-10-11"]).toEqual(["学习/新.md"]);
  });
  it("损坏存储安全过滤非法日期与类型", () => {
    expect(normalizeActivityHistory({ "2026-02-30": ["a.md"], "2026-10-11": ["a.md", 12, "a.md", ""], bad: "x" })).toEqual({ "2026-10-11": ["a.md"] });
  });
  it("统计时遵守排除规则，自动索引不会点亮热力图", () => {
    const history = { "2026-10-11": ["学习/数学.md", "学习/总览.md", "Templates/template.md"] };
    expect(activityCounts(history, 2026, path => path === "学习/数学.md").get(20261011)).toBe(1);
  });
  it("历史经过设置序列化重新加载后仍然存在，默认开启全库来源", () => {
    const settings = normalizeSettings(null);
    recordActivity(settings.dashboard.activityHistory, "学习/数学.md", "2026-10-11");
    settings.dashboard.activitySeeded = true;
    const restored = normalizeSettings(JSON.parse(JSON.stringify(settings)));
    expect(restored.dashboard.activitySource).toBe("vault");
    expect(restored.dashboard.activitySeeded).toBe(true);
    expect(activityCounts(restored.dashboard.activityHistory, 2026).get(20261011)).toBe(1);
    expect(normalizeSettings(null).dashboard.activityHistory).toEqual({});
  });
  it("文件夹重命名保留所有子笔记的历史", () => {
    const history = { "2026-10-11": ["旧目录/a.md", "旧目录/b.md"] };
    renameActivityPath(history, "旧目录", "新目录");
    expect(history["2026-10-11"]).toEqual(["新目录/a.md", "新目录/b.md"]);
  });
});
