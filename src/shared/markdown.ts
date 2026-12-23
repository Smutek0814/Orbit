/**
 * Markdown 解析工具：Frontmatter、可见字数统计、内部链接与标签提取。
 * 本模块为纯函数，不依赖 Obsidian API，可单独测试。
 */

export interface FrontmatterResult {
  /** Frontmatter 原文（不含首尾 --- 行），没有则为 null */
  raw: string | null;
  /** 键值对（值保持字符串原文，简单场景足够） */
  data: Record<string, string>;
  /** 数组型字段（如 tags） */
  listFields: Record<string, string[]>;
  /** 正文（已去除 frontmatter） */
  body: string;
}

const FM_START = /^---\s*$/;
const FM_LIST_ITEM = /^\s*-\s+(.*)$/;
const FM_KEY_VALUE = /^([A-Za-z0-9_一-龥\-]+)\s*:\s*(.*)$/;

/**
 * 解析文档开头的 YAML Frontmatter。
 * 只做浅层键值解析（值保留原文），损坏的 frontmatter 不会抛出异常，
 * 而是当作正文处理，保证单篇异常不影响整体流程。
 */
export function parseFrontmatter(text: string): FrontmatterResult {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length === 0 || !FM_START.test(lines[0])) {
    return { raw: null, data: {}, listFields: {}, body: normalized };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (FM_START.test(lines[i]) || lines[i].trim() === "...") {
      end = i;
      break;
    }
  }
  if (end === -1) {
    // 未闭合的 frontmatter：按正文处理，避免吞掉用户内容
    return { raw: null, data: {}, listFields: {}, body: normalized };
  }

  const rawLines = lines.slice(1, end);
  const data: Record<string, string> = {};
  const listFields: Record<string, string[]> = {};
  let currentListKey: string | null = null;

  for (const line of rawLines) {
    const listItem = line.match(FM_LIST_ITEM);
    if (listItem && currentListKey) {
      listFields[currentListKey].push(stripQuotes(listItem[1].trim()));
      continue;
    }
    const kv = line.match(FM_KEY_VALUE);
    if (kv) {
      const key = kv[1];
      const value = kv[2].trim();
      currentListKey = null;
      if (value === "") {
        // 可能是数组字段的开始
        currentListKey = key;
        listFields[key] = [];
        data[key] = "";
      } else if (/^\[.*\]$/.test(value)) {
        const inner = value.slice(1, -1).trim();
        listFields[key] = inner
          ? inner.split(",").map((s) => stripQuotes(s.trim()))
          : [];
        data[key] = value;
      } else {
        data[key] = stripQuotes(value);
      }
    }
  }

  const body = lines.slice(end + 1).join("\n");
  return { raw: rawLines.join("\n"), data, listFields, body };
}

function stripQuotes(s: string): string {
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s.slice(1, -1);
  }
  return s;
}

/** `[[目标|别名]]` / `[[目标]]` → 显示文字。 */
function wikiDisplay(target: string, alias?: string): string {
  return alias ? alias : baseName(target);
}

function baseName(target: string): string {
  const t = target.split("#")[0].trim();
  const parts = t.split("/");
  return parts[parts.length - 1] || t;
}

/**
 * 去除 Markdown 标记语法，保留可见文字。
 * 处理：围栏代码块标记（保留代码内容）、标题/强调/删除线标记、
 * 引用与列表标记、表格分隔行、行内代码反引号、HTML 标签、
 * 内部链接（保留别名或目标名）、Markdown 链接（保留链接文字）、图片（保留 alt）。
 */
export function stripMarkdown(text: string): string {
  let s = text.replace(/\r\n/g, "\n");

  // 围栏代码块：去掉围栏行与语言标注，保留代码内容
  s = s.replace(/^[ \t]*```[^\n]*$/gm, "");
  s = s.replace(/^[ \t]*~~~[^\n]*$/gm, "");

  // HTML 注释与标签
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, "");

  // 图片 alt 保留为可见文字
  s = s.replace(
    /!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_m, target: string, alias?: string) => wikiDisplay(target, alias)
  );
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");

  // 内部链接：[[目标|别名]] -> 别名；[[目标]] -> 目标去路径
  s = s.replace(
    /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_m, target: string, alias?: string) => wikiDisplay(target, alias)
  );

  // Markdown 链接 [文字](url) -> 文字
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

  // 标题、引用、列表标记
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
  s = s.replace(/^[ \t]{0,3}>+[ \t]?/gm, "");
  s = s.replace(/^[ \t]*([-*+]|\d+[.)])[ \t]+/gm, "");
  s = s.replace(/^[ \t]*[-=]{3,}\s*$/gm, ""); // 水平分割线 / setext 标题线

  // 表格分隔行 |---|:--:|
  s = s.replace(/^[ \t]*\|?[\s:|-]*-[-|:\s]*\|?[ \t]*$/gm, (line) =>
    /^[\s|:-]+$/.test(line) ? "" : line
  );

  // 行内代码反引号
  s = s.replace(/`{1,3}([^`]*)`{1,3}/g, "$1");

  // 强调、删除线标记
  s = s.replace(/(\*\*|__)(.*?)\1/g, "$2");
  s = s.replace(/(\*|_)(.*?)\1/g, "$2");
  s = s.replace(/~~(.*?)~~/g, "$1");

  // 表格竖线与脚注标记
  s = s.replace(/\|/g, " ");
  s = s.replace(/\[\^[^\]]*\]/g, "");

  return s;
}

/**
 * 统计可见文字数量：去除 frontmatter 与 Markdown 标记后，
 * 计算非空白字符数。中文按字计数。
 */
export function countVisibleCharacters(markdown: string): number {
  const { body } = parseFrontmatter(markdown);
  const visible = stripMarkdown(body);
  let count = 0;
  for (const ch of visible) {
    if (!/\s/.test(ch)) count++;
  }
  return count;
}

export interface WikilinkRef {
  /** 链接目标（不含 [[ ]]，不含 #锚点 与 |别名） */
  target: string;
  /** 显示文本（别名；无别名时为 null） */
  alias: string | null;
}

/**
 * 去掉围栏代码块（含内容）。
 * 代码块中的 #标签 与 [[链接]] 不应参与索引。
 */
export function stripCodeBlocks(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^[ \t]*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out.join("\n");
}

/** 提取内部链接（wiki 风格与标准 Markdown 链接指向 .md 的情况）。 */
export function extractInternalLinks(markdown: string): WikilinkRef[] {
  const { body } = parseFrontmatter(markdown);
  const source = stripCodeBlocks(body);
  const result: WikilinkRef[] = [];
  const seen = new Set<string>();

  const wikiRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  for (const m of source.matchAll(wikiRe)) {
    const rawTarget = m[1].trim();
    const anchorless = rawTarget.split("#")[0].trim();
    if (!anchorless) continue;
    const alias = m[2] ? m[2].trim() : null;
    const key = `${anchorless}|${alias ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ target: anchorless, alias });
  }

  // [文字](相对路径.md) 形式
  const mdRe = /\[([^\]]*)\]\(([^)]+\.md)(?:#[^)]*)?\)/gi;
  for (const m of source.matchAll(mdRe)) {
    const target = decodeURIComponent(m[2].trim()).replace(/\.md$/i, "");
    if (!target) continue;
    const alias = m[1].trim() || null;
    const key = `${target}|${alias ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ target, alias });
  }

  return result;
}

/** 提取标签：frontmatter tags（字符串/数组）+ 正文 #标签。 */
export function extractTags(markdown: string): string[] {
  const { data, listFields, body } = parseFrontmatter(markdown);
  const tags = new Set<string>();

  const fmList = listFields["tags"] ?? listFields["tag"] ?? [];
  for (const t of fmList) {
    const clean = t.trim().replace(/^#/, "");
    if (clean) tags.add(clean);
  }
  const fmScalar = data["tags"] ?? data["tag"];
  if (fmScalar && !fmScalar.startsWith("[")) {
    for (const part of fmScalar.split(/[,\s]+/)) {
      const clean = part.trim().replace(/^#/, "");
      if (clean) tags.add(clean);
    }
  }

  // 正文中的 #标签（排除代码块与行内代码中的内容）
  const noCode = stripCodeBlocks(body).replace(/`[^`\n]*`/g, "");
  const tagRe = /#([^\s#，。,;；!！?？"'()（）[\]{}]+)/g;
  for (const m of noCode.matchAll(tagRe)) {
    const clean = m[1].replace(/^#/, "");
    if (clean) tags.add(clean);
  }

  return [...tags];
}

/** 提取笔记标题：优先 frontmatter title，否则取文件名（去扩展名）。 */
export function extractTitle(markdown: string, filePath: string): string {
  const { data } = parseFrontmatter(markdown);
  const title = data["title"] ?? data["标题"];
  if (title && title.trim()) return title.trim();
  const base = filePath.split("/").pop() ?? filePath;
  return base.replace(/\.md$/i, "");
}

/** 从 frontmatter 中按候选键取第一个非空值。 */
export function frontmatterValue(
  markdown: string,
  keys: string[]
): string | null {
  const { data } = parseFrontmatter(markdown);
  for (const key of keys) {
    const v = data[key];
    if (v && v.trim()) return v.trim();
  }
  return null;
}
