/**
 * .gitignore 安全合并（纯函数，可单独测试）。
 *
 * 合并策略：只在文件末尾的 Orbit 管理区块中补齐缺失的规则；
 * 用户已有的任何内容（包括已有规则、注释）都不会被修改或删除。
 * 若用户手动删除了管理区块标记，则在文末新建区块，不影响其他内容。
 */

export const IGNORE_BLOCK_BEGIN = "# orbit:exclude:begin";
export const IGNORE_BLOCK_END = "# orbit:exclude:end";

export interface GitignoreMergeResult {
  content: string;
  /** 本次实际补充的规则 */
  addedRules: string[];
  changed: boolean;
}

/** 规范化单条规则：去掉空行与注释行，统一为正斜杠。 */
export function normalizeRule(rule: string): string | null {
  const trimmed = rule.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  return trimmed.replace(/\\/g, "/");
}

/**
 * 合并规则到 .gitignore 文本。
 * @param existing 现有 .gitignore 内容（可为空）
 * @param rules 希望保证存在的规则
 */
export function mergeGitignore(
  existing: string,
  rules: string[]
): GitignoreMergeResult {
  const wanted = new Set<string>();
  for (const r of rules) {
    const n = normalizeRule(r);
    if (n) wanted.add(n);
  }

  const normalizedExisting = existing.replace(/\r\n/g, "\n");
  const existingRules = new Set<string>();
  for (const line of normalizedExisting.split("\n")) {
    const n = normalizeRule(line);
    if (n) existingRules.add(n);
  }

  const missing = [...wanted].filter((r) => !existingRules.has(r)).sort();
  if (missing.length === 0) {
    return { content: existing, addedRules: [], changed: false };
  }

  const beginIndex = normalizedExisting.indexOf(IGNORE_BLOCK_BEGIN);
  const endIndex = normalizedExisting.indexOf(IGNORE_BLOCK_END);

  // 已有完整管理区块：在区块内 end 行之前补充缺失规则
  if (beginIndex !== -1 && endIndex !== -1 && beginIndex < endIndex) {
    const before = normalizedExisting.slice(0, endIndex);
    const after = normalizedExisting.slice(endIndex);
    const linesToInsert = missing.map((r) => `${r}\n`).join("");
    const content = `${before}${linesToInsert}${after}`;
    return { content, addedRules: missing, changed: true };
  }

  // 无管理区块（或区块损坏）：文末新建区块，不动已有内容
  const base = normalizedExisting.endsWith("\n") || normalizedExisting === ""
    ? normalizedExisting
    : normalizedExisting + "\n";
  const separator = normalizedExisting.trim() ? "\n" : "";
  const block =
    `${separator}${IGNORE_BLOCK_BEGIN}\n` +
    `# Orbit 自动补充的备份排除规则（可自由修改，插件只补充缺失项）\n` +
    missing.map((r) => `${r}\n`).join("") +
    `${IGNORE_BLOCK_END}\n`;
  return { content: base + block, addedRules: missing, changed: true };
}

/**
 * 校验远程仓库地址格式（HTTPS 或 SSH）。
 * 同时拒绝可能用于命令注入的字符——虽然执行层使用参数数组，
 * 这里仍做前置校验以便尽早给出可理解的错误信息。
 */
export function validateRemoteUrl(url: string): { ok: boolean; reason?: string } {
  const u = url.trim();
  if (!u) return { ok: false, reason: "远程仓库地址为空" };
  // 控制字符与 shell 元字符一律拒绝
  if (/[`$;|&<>\n\r\t"'\s]/.test(u)) {
    return { ok: false, reason: "地址包含不允许的特殊字符" };
  }
  const https = /^https:\/\/[^\s/]+\/[^\s/]+(?:\/[^\s/]+)*\/?$/i;
  const ssh = /^(ssh:\/\/)?[A-Za-z0-9_.-]+@[^\s/:]+:[^\s/]+(?:\/[^\s/]+)*\/?$/i;
  const sshFull = /^ssh:\/\/[^\s/:]+\/[^\s/]+(?:\/[^\s/]+)*\/?$/i;
  if (https.test(u) || ssh.test(u) || sshFull.test(u)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: "地址格式无法识别，请使用 HTTPS（https://github.com/用户/仓库.git）或 SSH（git@github.com:用户/仓库.git）格式",
  };
}
