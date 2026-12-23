/**
 * Git 备份与同步服务。
 *
 * 同步流程（全部由用户主动触发）：
 *   检查环境 → 检查本地变更 → 预览确认 → 纳入提交 → 获取远程状态
 *   → 协调本地与远程 → 推送 → 记录真实结果。
 *
 * 安全边界（不可违反）：
 *   - 不使用强制推送、不删除远程文件、不执行 reset/clean 等破坏性命令；
 *   - 不丢弃未提交变更（本地变更会纳入提交或保持原样）；
 *   - 远程状态获取失败时立即停止，不继续任何写操作；
 *   - 本地与远程历史发散且无法自动安全合并时停止并给出人工处理指引；
 *   - 凭据交由系统 Git 凭据管理器处理，插件不存储任何凭据；
 *   - 所有命令以参数数组执行，杜绝命令注入。
 */

import { App, TFile, normalizePath } from "obsidian";
import type { GitSyncSettings } from "../settings/types";
import { renderTemplate } from "../shared/template";
import { today } from "../shared/date";
import {
  GitRunner,
  parsePorcelain,
  sanitize,
  type ChangeEntry,
  type GitResult,
} from "./gitRunner";
import { mergeGitignore, validateRemoteUrl } from "./gitignore";

export type { ChangeEntry, GitResult };

export type SyncStage =
  | "idle"
  | "checking-env"
  | "checking-changes"
  | "preview"
  | "committing"
  | "fetching"
  | "pushing"
  | "success"
  | "failed";

export interface SyncPlan {
  gitAvailable: boolean;
  gitVersion: string;
  vaultPath: string;
  isRepo: boolean;
  branch: string;
  remoteUrl: string;
  remoteConfigured: boolean;
  /** 设置中的地址与仓库现有远程地址是否一致 */
  remoteMismatch: boolean;
  existingRemoteUrl: string;
  changes: ChangeEntry[];
  /** 需要向 .gitignore 补充的规则 */
  ignoreAdditions: string[];
  needsInit: boolean;
  needsRemoteAdd: boolean;
  isFirstPush: boolean;
  /** 探测过程中的警告信息 */
  warnings: string[];
}

export interface SyncProgress {
  stage: SyncStage;
  message: string;
}

export interface SyncOutcome {
  success: boolean;
  stage: SyncStage;
  message: string;
  /** 已脱敏的错误详情 */
  error: string;
  committed: boolean;
  pushed: boolean;
  /** 已提交的文件数 */
  committedFiles: number;
}

export type ProgressCallback = (progress: SyncProgress) => void;

const AUTH_ERROR_PATTERNS = [
  /authentication failed/i,
  /permission denied/i,
  /could not read username/i,
  /could not read password/i,
  /terminal prompts disabled/i,
  /access denied/i,
  /403/i,
  /401/i,
];

export class GitSyncService {
  readonly runner = new GitRunner();
  private syncing = false;

  constructor(
    private readonly app: App,
    private readonly getSettings: () => GitSyncSettings,
    private readonly saveSettings: () => Promise<void>
  ) {}

  get isSyncing(): boolean {
    return this.syncing;
  }

  /** 笔记库根目录的本地路径（非桌面环境返回 null）。 */
  vaultPath(): string | null {
    const adapter = this.app.vault.adapter as unknown as {
      getBasePath?: () => string;
    };
    if (typeof adapter?.getBasePath !== "function") return null;
    try {
      return adapter.getBasePath();
    } catch {
      return null;
    }
  }

  /**
   * 探测 Git 环境与仓库状态（只读操作）。
   * 失败不会抛出异常，而是把诊断信息放进 warnings。
   */
  async probe(): Promise<SyncPlan> {
    const settings = this.getSettings();
    const plan: SyncPlan = {
      gitAvailable: false,
      gitVersion: "",
      vaultPath: "",
      isRepo: false,
      branch: "",
      remoteUrl: settings.remoteUrl.trim(),
      remoteConfigured: false,
      remoteMismatch: false,
      existingRemoteUrl: "",
      changes: [],
      ignoreAdditions: [],
      needsInit: false,
      needsRemoteAdd: false,
      isFirstPush: false,
      warnings: [],
    };

    const vaultPath = this.vaultPath();
    if (!vaultPath) {
      plan.warnings.push("当前环境无法获取笔记库本地路径（Git 同步仅支持桌面端）");
      return plan;
    }
    plan.vaultPath = vaultPath;

    if (!this.runner.isSupported()) {
      plan.warnings.push("当前运行环境缺少 Node 能力，无法执行 Git 命令（仅支持桌面端）");
      return plan;
    }

    const version = await this.runner.run(vaultPath, ["--version"], 10000);
    if (!version.ok) {
      plan.warnings.push(
        "未检测到可用的 Git，请先安装 Git 并确保其在系统 PATH 中：" + version.error
      );
      return plan;
    }
    plan.gitAvailable = true;
    plan.gitVersion = version.stdout.trim();

    const inside = await this.runner.run(
      vaultPath,
      ["rev-parse", "--is-inside-work-tree"],
      10000
    );
    plan.isRepo = inside.ok && inside.stdout.trim() === "true";
    if (!plan.isRepo) {
      plan.needsInit = true;
      plan.warnings.push("当前笔记库还不是 Git 仓库，同步时需要先初始化本地仓库");
      return plan;
    }

    const branchRes = await this.runner.run(
      vaultPath,
      ["rev-parse", "--abbrev-ref", "HEAD"],
      10000
    );
    plan.branch = branchRes.ok ? branchRes.stdout.trim() : "";
    if (!plan.branch || plan.branch === "HEAD") {
      plan.warnings.push("当前处于分离 HEAD 状态或尚无提交，将在首次提交后确定分支名");
      plan.branch = plan.branch === "HEAD" ? "" : plan.branch;
    }

    const remoteName = settings.remoteName.trim() || "origin";
    const remoteRes = await this.runner.run(
      vaultPath,
      ["remote", "get-url", remoteName],
      10000
    );
    plan.existingRemoteUrl = remoteRes.ok ? remoteRes.stdout.trim() : "";
    plan.remoteConfigured = plan.existingRemoteUrl.length > 0;
    if (plan.remoteConfigured) {
      if (
        settings.remoteUrl.trim() &&
        stripGitSuffix(settings.remoteUrl) !== stripGitSuffix(plan.existingRemoteUrl)
      ) {
        plan.remoteMismatch = true;
        plan.warnings.push(
          `设置中的仓库地址与本地记录的远程地址不一致：\n设置：${settings.remoteUrl}\n本地：${plan.existingRemoteUrl}`
        );
      }
    } else {
      plan.needsRemoteAdd = true;
      if (!settings.remoteUrl.trim()) {
        plan.warnings.push("尚未配置远程仓库地址");
      }
    }

    // 变更列表
    const status = await this.runner.run(vaultPath, ["status", "--porcelain"], 30000);
    if (status.ok) {
      plan.changes = parsePorcelain(status.stdout);
    } else {
      plan.warnings.push("读取本地变更失败：" + status.error);
    }

    // .gitignore 待补充规则
    if (settings.manageGitignore) {
      const igPath = normalizePath(".gitignore");
      let existing = "";
      const igFile = this.app.vault.getAbstractFileByPath(igPath);
      if (igFile instanceof TFile) {
        try {
          existing = await this.app.vault.read(igFile);
        } catch {
          existing = "";
        }
      }
      const merged = mergeGitignore(existing, settings.excludePatterns);
      plan.ignoreAdditions = merged.addedRules;
    }

    // 是否首次推送：远程分支不存在
    const effectiveBranch = plan.branch || (await this.guessDefaultBranch(vaultPath));
    if (effectiveBranch) {
      plan.branch = effectiveBranch;
      const remoteBranch = await this.runner.run(
        vaultPath,
        ["rev-parse", "--verify", `refs/remotes/${remoteName}/${effectiveBranch}`],
        10000
      );
      plan.isFirstPush = plan.remoteConfigured && !remoteBranch.ok;
    }

    return plan;
  }

  /** 无提交时的分支名探测：init 默认分支或 main/master。 */
  private async guessDefaultBranch(vaultPath: string): Promise<string> {
    const sym = await this.runner.run(
      vaultPath,
      ["symbolic-ref", "--short", "HEAD"],
      10000
    );
    if (sym.ok && sym.stdout.trim()) return sym.stdout.trim();
    return "main";
  }

  /**
   * 执行同步。必须由用户主动触发。
   * @param plan 由 probe() 得到的最新状态
   * @param commitMessage 用户确认过的提交说明
   */
  async sync(
    plan: SyncPlan,
    commitMessage: string,
    onProgress?: ProgressCallback
  ): Promise<SyncOutcome> {
    if (this.syncing) {
      return {
        success: false,
        stage: "failed",
        message: "已有同步任务正在进行",
        error: "同步任务互斥，请等待当前任务完成",
        committed: false,
        pushed: false,
        committedFiles: 0,
      };
    }
    this.syncing = true;
    const report = (stage: SyncStage, message: string) =>
      onProgress?.({ stage, message });

    try {
      return await this.runSync(plan, commitMessage, report);
    } finally {
      this.syncing = false;
    }
  }

  private async runSync(
    plan: SyncPlan,
    commitMessage: string,
    report: (stage: SyncStage, message: string) => void
  ): Promise<SyncOutcome> {
    const settings = this.getSettings();
    const vaultPath = this.vaultPath();
    const fail = (
      stage: SyncStage,
      message: string,
      error: string,
      committed: boolean,
      committedFiles: number
    ): SyncOutcome => ({
      success: false,
      stage: "failed",
      message,
      error: sanitize(error),
      committed,
      pushed: false,
      committedFiles,
    });

    // ── 1. 验证环境 ──────────────────────────────────────────────
    report("checking-env", "正在检查环境");
    if (!vaultPath) {
      return fail("checking-env", "无法获取笔记库路径", "非桌面环境", false, 0);
    }
    if (!plan.gitAvailable) {
      return fail("checking-env", "Git 不可用", plan.warnings.join("；"), false, 0);
    }

    const urlCheck = validateRemoteUrl(settings.remoteUrl);
    if (!urlCheck.ok) {
      return fail("checking-env", "远程仓库地址无效", urlCheck.reason ?? "", false, 0);
    }

    const remoteName = settings.remoteName.trim() || "origin";

    // ── 2. 仓库初始化 / 远程配置 ─────────────────────────────────
    if (plan.needsInit) {
      report("checking-env", "正在初始化本地 Git 仓库");
      const init = await this.runner.run(vaultPath, ["init"], 60000);
      if (!init.ok) {
        return fail("checking-env", "初始化本地仓库失败", init.error, false, 0);
      }
    }

    if (plan.needsRemoteAdd || plan.remoteMismatch) {
      report("checking-env", "正在配置远程仓库");
      const targetUrl = settings.remoteUrl.trim();
      const setUrl = plan.remoteConfigured
        ? await this.runner.run(vaultPath, ["remote", "set-url", remoteName, targetUrl], 15000)
        : await this.runner.run(vaultPath, ["remote", "add", remoteName, targetUrl], 15000);
      if (!setUrl.ok) {
        return fail("checking-env", "配置远程仓库失败", setUrl.error, false, 0);
      }
    }

    // ── 3. .gitignore 安全合并（只追加缺失规则） ─────────────────
    if (settings.manageGitignore && plan.ignoreAdditions.length > 0) {
      report("checking-changes", "正在补充备份排除规则");
      const ok = await this.applyGitignore(plan.ignoreAdditions);
      if (!ok) {
        return fail(
          "checking-changes",
          "更新 .gitignore 失败",
          "无法写入 .gitignore，已停止以避免提交不该备份的文件",
          false,
          0
        );
      }
    }

    // ── 4. 检查本地变更 ──────────────────────────────────────────
    report("checking-changes", "正在检查本地变更");
    const status = await this.runner.run(vaultPath, ["status", "--porcelain"], 60000);
    if (!status.ok) {
      return fail("checking-changes", "读取本地变更失败", status.error, false, 0);
    }
    const changes = parsePorcelain(status.stdout);

    if (changes.length === 0) {
      return {
        success: true,
        stage: "success",
        message: "笔记库已是最新状态，没有需要提交的新内容",
        error: "",
        committed: false,
        pushed: false,
        committedFiles: 0,
      };
    }

    // ── 5. 纳入提交 ──────────────────────────────────────────────
    report("committing", "正在创建提交");
    const add = await this.runner.run(vaultPath, ["add", "-A"], 300000);
    if (!add.ok) {
      return fail("committing", "暂存文件失败", add.error, false, 0);
    }

    const staged = await this.runner.run(
      vaultPath,
      ["diff", "--cached", "--name-only"],
      60000
    );
    if (!staged.ok) {
      return fail("committing", "读取暂存内容失败", staged.error, false, 0);
    }
    const stagedFiles = staged.stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (stagedFiles.length === 0) {
      return {
        success: true,
        stage: "success",
        message: "没有符合规则的新内容需要提交（可能均已被忽略规则排除）",
        error: "",
        committed: false,
        pushed: false,
        committedFiles: 0,
      };
    }

    const message = this.renderCommitMessage(commitMessage);
    const commit = await this.runner.run(vaultPath, ["commit", "-m", message], 300000);
    if (!commit.ok) {
      return fail(
        "committing",
        "创建提交失败",
        commit.error,
        false,
        stagedFiles.length
      );
    }

    // ── 6. 获取远程状态 ──────────────────────────────────────────
    report("fetching", "正在获取远程状态");
    const fetch = await this.runner.run(
      vaultPath,
      ["fetch", remoteName],
      120000
    );
    if (!fetch.ok) {
      return fail(
        "fetching",
        "获取远程状态失败，已停止同步（本地提交已保留）",
        fetch.error,
        true,
        stagedFiles.length
      );
    }

    const branch = plan.branch || (await this.guessDefaultBranch(vaultPath));
    const remoteRef = `refs/remotes/${remoteName}/${branch}`;
    const remoteBranch = await this.runner.run(
      vaultPath,
      ["rev-parse", "--verify", remoteRef],
      15000
    );

    if (remoteBranch.ok) {
      const divergence = await this.runner.run(
        vaultPath,
        ["rev-list", "--left-right", "--count", `HEAD...${remoteRef}`],
        30000
      );
      if (divergence.ok) {
        const [localOnlyRaw, remoteOnlyRaw] = divergence.stdout.trim().split(/\s+/);
        const localOnly = Number(localOnlyRaw) || 0;
        const remoteOnly = Number(remoteOnlyRaw) || 0;
        if (remoteOnly > 0 && localOnly > 0) {
          // 双方都有新提交：尝试安全的 rebase 协调；失败立即回滚并停止
          report("fetching", "正在协调本地与远程提交");
          const rebase = await this.runner.run(
            vaultPath,
            ["pull", "--rebase", remoteName, branch],
            300000
          );
          if (!rebase.ok) {
            await this.runner.run(vaultPath, ["rebase", "--abort"], 60000);
            return fail(
              "fetching",
              "本地与远程存在无法自动合并的差异，已停止以保护数据",
              `${rebase.error}\n请手动执行「git pull --rebase」解决差异后重新同步。你的本地提交与文件均已保留。`,
              true,
              stagedFiles.length
            );
          }
        }
      }
    }

    // ── 7. 推送 ──────────────────────────────────────────────────
    report("pushing", "正在同步远程仓库");
    const pushArgs = remoteBranch.ok
      ? ["push", remoteName, `HEAD:${branch}`]
      : ["push", "-u", remoteName, `HEAD:${branch}`];
    const push = await this.runner.run(vaultPath, pushArgs, 600000);
    if (!push.ok) {
      const authHint = AUTH_ERROR_PATTERNS.some((re) => re.test(push.error))
        ? "\n可能原因：Git 凭据未配置。请在系统 Git 中完成 GitHub 认证" +
          "（推荐安装 Git Credential Manager，或配置 SSH 密钥）后重试。"
        : "";
      return fail(
        "pushing",
        "推送失败，本地提交已保留",
        push.error + authHint,
        true,
        stagedFiles.length
      );
    }

    const now = new Date().toISOString();
    settings.lastSyncTime = now;
    settings.lastSyncResult = `同步成功（提交 ${stagedFiles.length} 个文件）`;
    settings.lastSyncError = "";
    await this.saveSettings();

    report("success", "同步成功");
    return {
      success: true,
      stage: "success",
      message: `同步成功：已提交并推送 ${stagedFiles.length} 个文件`,
      error: "",
      committed: true,
      pushed: true,
      committedFiles: stagedFiles.length,
    };
  }

  /** 向 .gitignore 追加缺失规则（不改动用户已有内容）。 */
  private async applyGitignore(additions: string[]): Promise<boolean> {
    const path = normalizePath(".gitignore");
    let existing = "";
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      try {
        existing = await this.app.vault.read(file);
      } catch {
        return false;
      }
    }
    const merged = mergeGitignore(existing, this.getSettings().excludePatterns);
    if (!merged.changed) return true;
    try {
      if (file instanceof TFile) {
        await this.app.vault.modify(file, merged.content);
      } else {
        await this.app.vault.create(path, merged.content);
      }
      return true;
    } catch {
      return false;
    }
  }

  /** 渲染提交说明模板（{{date}} {{time}}）。 */
  renderCommitMessage(template: string): string {
    const now = new Date();
    try {
      const rendered = renderTemplate(template, {
        date: today(),
        hour: now.getHours(),
        minute: now.getMinutes(),
        second: now.getSeconds(),
      });
      return rendered.content.trim() || "Orbit 备份";
    } catch {
      return "Orbit 备份";
    }
  }

  /** 记录失败结果（脱敏后持久化）。 */
  async recordFailure(outcome: SyncOutcome): Promise<void> {
    const settings = this.getSettings();
    settings.lastSyncTime = new Date().toISOString();
    settings.lastSyncResult = outcome.message;
    settings.lastSyncError = sanitize(outcome.error).slice(0, 1000);
    await this.saveSettings();
  }
}

function stripGitSuffix(url: string): string {
  return url.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
}
