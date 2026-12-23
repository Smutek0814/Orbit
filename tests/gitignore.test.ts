import { describe, expect, it } from "vitest";
import {
  IGNORE_BLOCK_BEGIN,
  IGNORE_BLOCK_END,
  mergeGitignore,
  normalizeRule,
  validateRemoteUrl,
} from "../src/git-sync/gitignore";
import { sanitize, parsePorcelain } from "../src/git-sync/gitRunner";

describe("normalizeRule", () => {
  it("规范化规则", () => {
    expect(normalizeRule("  .trash/  ")).toBe(".trash/");
    expect(normalizeRule("a\\b")).toBe("a/b");
    expect(normalizeRule("# 注释")).toBeNull();
    expect(normalizeRule("   ")).toBeNull();
  });
});

describe("mergeGitignore", () => {
  it("已有内容不受影响，只在管理区块补充缺失规则", () => {
    const existing = "# 我的规则\n*.tmp\n";
    const result = mergeGitignore(existing, ["*.tmp", ".trash/", "node_modules/"]);
    expect(result.changed).toBe(true);
    expect(result.addedRules).toEqual([".trash/", "node_modules/"]);
    expect(result.content).toContain("# 我的规则\n*.tmp\n");
    expect(result.content).toContain(IGNORE_BLOCK_BEGIN);
    expect(result.content).toContain(IGNORE_BLOCK_END);
  });

  it("不重复添加已有规则", () => {
    const first = mergeGitignore("", [".trash/"]);
    const second = mergeGitignore(first.content, [".trash/"]);
    expect(second.changed).toBe(false);
    expect(second.addedRules).toEqual([]);
  });

  it("幂等：同一规则集重复合并不变化", () => {
    const rules = [".trash/", "node_modules/", ".env"];
    const first = mergeGitignore("", rules);
    const third = mergeGitignore(first.content, rules);
    expect(third.content).toBe(first.content);
  });

  it("在管理区块内补充缺失规则", () => {
    const first = mergeGitignore("", [".trash/"]);
    const second = mergeGitignore(first.content, [".trash/", "node_modules/"]);
    expect(second.addedRules).toEqual(["node_modules/"]);
    const beginCount = second.content.split(IGNORE_BLOCK_BEGIN).length - 1;
    expect(beginCount).toBe(1);
  });

  it("用户删除管理区块标记后安全重建，不吞掉已有内容", () => {
    const existing = "# 用户规则\n*.log\n用户注释\n";
    const result = mergeGitignore(existing, ["*.log"]);
    expect(result.content.startsWith("# 用户规则\n*.log\n用户注释\n")).toBe(true);
  });
});

describe("validateRemoteUrl", () => {
  it("接受标准 HTTPS 与 SSH 地址", () => {
    expect(validateRemoteUrl("https://github.com/user/repo.git").ok).toBe(true);
    expect(validateRemoteUrl("https://github.com/user/repo").ok).toBe(true);
    expect(validateRemoteUrl("git@github.com:user/repo.git").ok).toBe(true);
    expect(validateRemoteUrl("ssh://git@github.com/user/repo.git").ok).toBe(true);
    expect(validateRemoteUrl("https://gitlab.com/group/sub/repo.git").ok).toBe(true);
  });

  it("拒绝空地址与非法格式", () => {
    expect(validateRemoteUrl("").ok).toBe(false);
    expect(validateRemoteUrl("not-a-url").ok).toBe(false);
    expect(validateRemoteUrl("ftp://github.com/user/repo").ok).toBe(false);
    expect(validateRemoteUrl("github.com/user/repo").ok).toBe(false);
  });

  it("拒绝包含 shell 元字符的地址（命令注入防护）", () => {
    expect(validateRemoteUrl("https://github.com/user/repo; rm -rf ~").ok).toBe(false);
    expect(validateRemoteUrl("https://github.com/user/$(whoami)").ok).toBe(false);
    expect(validateRemoteUrl("https://github.com/user/`id`").ok).toBe(false);
    expect(validateRemoteUrl("https://github.com/user/repo\n.git").ok).toBe(false);
  });
});

describe("sanitize（敏感信息脱敏）", () => {
  it("隐藏 URL 内嵌凭据", () => {
    const out = sanitize("fatal: https://user:ghp_secret123@github.com/repo.git");
    expect(out).not.toContain("ghp_secret123");
    expect(out).toContain("https://***@github.com/repo.git");
  });

  it("隐藏常见令牌", () => {
    expect(sanitize("token ghp_abcdef123456")).not.toContain("ghp_abcdef123456");
    expect(sanitize("xoxb-12345-abcdef")).not.toContain("12345-abcdef");
    expect(sanitize("Authorization: Bearer abc.def.ghi")).not.toContain("abc.def.ghi");
  });

  it("隐藏私钥块", () => {
    const key = "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----";
    const out = sanitize(`error: ${key}`);
    expect(out).not.toContain("MIIE");
    expect(out).toContain("***PRIVATE KEY***");
  });

  it("普通错误信息不被破坏", () => {
    const msg = "error: failed to push some refs to 'origin'";
    expect(sanitize(msg)).toBe(msg);
  });
});

describe("parsePorcelain", () => {
  it("解析修改、新增、删除与重命名", () => {
    const output = [
      " M notes/a.md",
      "A  notes/b.md",
      " D notes/c.md",
      "R  notes/old.md -> notes/new.md",
      "?? untracked.md",
      "",
    ].join("\n");
    const entries = parsePorcelain(output);
    expect(entries).toHaveLength(5);
    expect(entries[0]).toEqual({ path: "notes/a.md", status: "M" });
    expect(entries[1]).toEqual({ path: "notes/b.md", status: "A" });
    expect(entries[2]).toEqual({ path: "notes/c.md", status: "D" });
    expect(entries[3]).toEqual({ path: "notes/new.md", status: "R" });
    expect(entries[4]).toEqual({ path: "untracked.md", status: "??" });
  });

  it("处理带引号路径（含空格）", () => {
    const entries = parsePorcelain('?? "my notes/笔记 a.md"');
    expect(entries[0].path).toBe("my notes/笔记 a.md");
  });

  it("空输出返回空数组", () => {
    expect(parsePorcelain("")).toEqual([]);
    expect(parsePorcelain("\n\n")).toEqual([]);
  });
});
