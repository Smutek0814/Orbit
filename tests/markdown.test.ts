import { describe, expect, it } from "vitest";
import {
  countVisibleCharacters,
  extractInternalLinks,
  extractTags,
  extractTitle,
  frontmatterValue,
  parseFrontmatter,
  stripMarkdown,
} from "../src/shared/markdown";

describe("parseFrontmatter", () => {
  it("解析简单键值与数组", () => {
    const text = `---
title: 函数笔记
date: 2026-10-09
tags: [数学, 函数]
subject: 数学
---
正文内容`;
    const result = parseFrontmatter(text);
    expect(result.data["title"]).toBe("函数笔记");
    expect(result.data["date"]).toBe("2026-10-09");
    expect(result.data["subject"]).toBe("数学");
    expect(result.listFields["tags"]).toEqual(["数学", "函数"]);
    expect(result.body).toBe("正文内容");
  });

  it("解析块状数组与引号值", () => {
    const text = `---
tags:
  - 数学
  - "函数"
title: "带引号的标题"
---
正文`;
    const result = parseFrontmatter(text);
    expect(result.listFields["tags"]).toEqual(["数学", "函数"]);
    expect(result.data["title"]).toBe("带引号的标题");
  });

  it("无 frontmatter 时全文作为正文", () => {
    const result = parseFrontmatter("# 标题\n正文");
    expect(result.raw).toBeNull();
    expect(result.body).toBe("# 标题\n正文");
  });

  it("未闭合的 frontmatter 不吞掉正文", () => {
    const text = `---\ntitle: x\n正文继续`;
    const result = parseFrontmatter(text);
    expect(result.raw).toBeNull();
    expect(result.body).toContain("正文继续");
  });

  it("损坏的 YAML 行不会抛出异常", () => {
    const text = `---
:::
title: ok
---
正文`;
    const result = parseFrontmatter(text);
    expect(result.data["title"]).toBe("ok");
  });
});

describe("stripMarkdown / countVisibleCharacters", () => {
  it("不计入 frontmatter", () => {
    expect(countVisibleCharacters("---\ntitle: 秘密\n---\n可见")).toBe(2);
  });

  it("不计入 Markdown 标记", () => {
    expect(countVisibleCharacters("# 标题")).toBe(2);
    expect(countVisibleCharacters("**加粗**")).toBe(2);
    expect(countVisibleCharacters("- 列表项")).toBe(3);
    expect(countVisibleCharacters("> 引用")).toBe(2);
  });

  it("保留链接显示文字", () => {
    expect(countVisibleCharacters("[链接文字](https://example.com)")).toBe(4);
    expect(countVisibleCharacters("[[目标|别名]]")).toBe(2);
    expect(countVisibleCharacters("[[数学/函数]]")).toBe(2);
  });

  it("排除空白字符", () => {
    expect(countVisibleCharacters("  a  b  \n\n c ")).toBe(3);
    expect(countVisibleCharacters("你好 世界")).toBe(4);
  });

  it("代码块内容计入但围栏不计入", () => {
    expect(countVisibleCharacters("```js\nabc\n```")).toBe(3);
    expect(countVisibleCharacters("`code`")).toBe(4);
  });

  it("表格分隔行不计入", () => {
    const md = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    const count = countVisibleCharacters(md);
    expect(count).toBe(4); // a b 1 2
  });
});

describe("extractInternalLinks", () => {
  it("提取 wiki 链接（含锚点与别名）", () => {
    const links = extractInternalLinks(
      "[[数学/函数|函数]] [[英语/语法]] [[物理/力学#重点|重点]]"
    );
    expect(links).toContainEqual({ target: "数学/函数", alias: "函数" });
    expect(links).toContainEqual({ target: "英语/语法", alias: null });
    expect(links).toContainEqual({ target: "物理/力学", alias: "重点" });
  });

  it("提取 Markdown 链接指向 md", () => {
    const links = extractInternalLinks("[文字](数学/函数.md)");
    expect(links).toContainEqual({ target: "数学/函数", alias: "文字" });
  });

  it("去重", () => {
    const links = extractInternalLinks("[[a]] [[a]] [[a|b]]");
    expect(links.length).toBe(2);
  });

  it("frontmatter 中的链接不计入正文链接", () => {
    const links = extractInternalLinks("---\nup: [[x]]\n---\n[[y]]");
    expect(links).toEqual([{ target: "y", alias: null }]);
  });
});

describe("extractTags", () => {
  it("frontmatter 数组标签 + 正文标签", () => {
    const tags = extractTags("---\ntags: [数学, 重点]\n---\n内容 #函数 #复习");
    expect(tags).toContain("数学");
    expect(tags).toContain("重点");
    expect(tags).toContain("函数");
    expect(tags).toContain("复习");
  });

  it("frontmatter 字符串标签", () => {
    const tags = extractTags("---\ntags: 数学,英语\n---\n");
    expect(tags).toContain("数学");
    expect(tags).toContain("英语");
  });

  it("代码块中的 # 不算标签", () => {
    const tags = extractTags("```\n#注释不算\n```\n#真标签");
    expect(tags).toEqual(["真标签"]);
  });
});

describe("extractTitle / frontmatterValue", () => {
  it("优先 frontmatter title", () => {
    expect(extractTitle("---\ntitle: 我的标题\n---\n", "Study/数学/函数.md")).toBe("我的标题");
    expect(extractTitle("正文", "Study/数学/函数.md")).toBe("函数");
  });

  it("frontmatterValue 取第一个非空", () => {
    expect(frontmatterValue("---\ndate: 2026-01-01\n---", ["日期", "date"])).toBe("2026-01-01");
    expect(frontmatterValue("正文", ["date"])).toBeNull();
  });
});

describe("stripMarkdown 综合", () => {
  it("混合内容输出可见文字", () => {
    const md = `# 标题

- [ ] 待办项
- [x] 完成项

| 列1 | 列2 |
| --- | --- |
| 值1 | 值2 |

**加粗** 与 *斜体* 与 ~~删除~~
`;
    const visible = stripMarkdown(md);
    expect(visible).toContain("待办项");
    expect(visible).toContain("值1");
    expect(visible).toContain("加粗");
    expect(visible).not.toContain("|");
    expect(visible).not.toContain("**");
  });
});
