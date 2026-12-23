/**
 * Git 执行层集成测试：在临时目录中运行真实 Git 命令，
 * 验证参数数组执行、输出解析与错误脱敏在目标环境下可用。
 * （GitSyncService 的完整同步流程依赖 Obsidian 运行时，
 *   这里验证其底层的 GitRunner 能力。）
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { GitRunner, parsePorcelain, sanitize } from "../src/git-sync/gitRunner";

// 测试环境以 ESM 运行（无全局 require），注入真实的 child_process；
// Obsidian 桌面端由 GitRunner 自行延迟加载，行为不受影响。
const runner = new GitRunner(execFile as unknown as ConstructorParameters<typeof GitRunner>[0]);
let repoDir = "";

beforeAll(async () => {
  repoDir = mkdtempSync(join(tmpdir(), "orbit-git-test-"));
  await runner.run(repoDir, ["init"], 30000);
  await runner.run(repoDir, ["config", "user.name", "Orbit Test"], 10000);
  await runner.run(repoDir, ["config", "user.email", "orbit@test.local"], 10000);
  await runner.run(repoDir, ["config", "commit.gpgsign", "false"], 10000);
});

afterAll(() => {
  if (repoDir && existsSync(repoDir)) {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

describe("GitRunner 与真实 Git 的兼容性", () => {
  it("环境中可用 git --version", async () => {
    expect(runner.isSupported()).toBe(true);
    const result = await runner.run(repoDir, ["--version"], 10000);
    expect(result.ok).toBe(true);
    expect(result.stdout).toContain("git version");
  });

  it("init 后被识别为 Git 仓库", async () => {
    const result = await runner.run(
      repoDir,
      ["rev-parse", "--is-inside-work-tree"],
      10000
    );
    expect(result.ok).toBe(true);
    expect(result.stdout.trim()).toBe("true");
  });

  it("命令以参数数组执行，参数中的特殊字符不会被 shell 解释", async () => {
    // 若存在命令注入，这个文件名会被拆成多个参数执行；参数数组方式会原样创建
    const weirdName = "a; echo injected.txt";
    writeFileSync(join(repoDir, weirdName), "content");
    const status = await runner.run(repoDir, ["status", "--porcelain"], 10000);
    expect(status.ok).toBe(true);
    expect(status.stdout).toContain(weirdName);
  });

  it("add / commit / status 全流程可用", async () => {
    writeFileSync(join(repoDir, "note.md"), "# 测试笔记\n");
    const add = await runner.run(repoDir, ["add", "-A"], 10000);
    expect(add.ok).toBe(true);

    const status = await runner.run(repoDir, ["status", "--porcelain"], 10000);
    const entries = parsePorcelain(status.stdout);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.path === "note.md")).toBe(true);

    const commit = await runner.run(
      repoDir,
      ["commit", "-m", "Orbit 测试提交"],
      30000
    );
    expect(commit.ok).toBe(true);

    const log = await runner.run(repoDir, ["log", "--oneline", "-1"], 10000);
    expect(log.ok).toBe(true);
    expect(log.stdout).toContain("Orbit 测试提交");

    // 无变更时 status 为空 → 对应「不创建空提交」的判断依据
    const clean = await runner.run(repoDir, ["status", "--porcelain"], 10000);
    expect(parsePorcelain(clean.stdout)).toEqual([]);
  });

  it("不存在的子命令返回可诊断的错误而不是抛出异常", async () => {
    const result = await runner.run(repoDir, ["totally-invalid-command"], 10000);
    expect(result.ok).toBe(false);
    expect(result.error.length).toBeGreaterThan(0);
    // 错误信息已脱敏
    expect(result.error).toBe(sanitize(result.error));
  });

  it("中文路径与中文提交信息正常处理", async () => {
    writeFileSync(join(repoDir, "学习笔记.md"), "# 中文路径测试\n");
    const add = await runner.run(repoDir, ["add", "-A"], 10000);
    expect(add.ok).toBe(true);
    const commit = await runner.run(
      repoDir,
      ["commit", "-m", "备份：中文提交说明"],
      30000
    );
    expect(commit.ok).toBe(true);
    const log = await runner.run(repoDir, ["log", "--oneline", "-1"], 10000);
    expect(log.stdout).toContain("备份：中文提交说明");
  });
});
