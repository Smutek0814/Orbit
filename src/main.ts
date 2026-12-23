/**
 * Orbit 插件入口：生命周期、命令注册与各模块编排。
 */

import {
  Modal,
  Notice,
  Plugin,
  Setting,
  TAbstractFile,
  TFile,
  debounce,
} from "obsidian";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type OrbitSettings,
} from "./settings/types";
import { OrbitSettingTab, type SettingsSection } from "./settings/tab";
import { DailyNotesService } from "./daily-notes/service";
import { VaultStatsService } from "./dashboard/stats";
import { recordActivity, seedActivity, renameActivityPath } from "./dashboard/activity";
import { DashboardView, DASHBOARD_VIEW_TYPE } from "./dashboard/view";
import { GitSyncService } from "./git-sync/service";
import { SyncPreviewModal } from "./git-sync/previewModal";
import { formatDate, parseDate, today, weekdayName, type OrbitDate } from "./shared/date";
import { validateRemoteUrl } from "./git-sync/gitignore";

export default class OrbitPlugin extends Plugin {
  settings: OrbitSettings = DEFAULT_SETTINGS;

  dailyNotes!: DailyNotesService;
  statsService!: VaultStatsService;
  gitSyncService!: GitSyncService;

  private settingsTab!: OrbitSettingTab;
  private dashboardRefresh: (() => void) | null = null;
  private settingsWrite: Promise<void> = Promise.resolve();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.dailyNotes = new DailyNotesService(this.app);
    this.statsService = new VaultStatsService(this.app, () =>
      this.settings.dashboard.statsExcludeFolders
    );
    this.gitSyncService = new GitSyncService(
      this.app,
      () => this.settings.gitSync,
      () => this.saveSettings()
    );

    this.registerView(DASHBOARD_VIEW_TYPE, (leaf) => new DashboardView(leaf, this));
    this.settingsTab = new OrbitSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.addRibbonIcon("layout-dashboard", "打开 Orbit 仪表盘", () =>
      void this.activateDashboard()
    );

    this.registerCommands();
    this.registerVaultListeners();
    this.app.workspace.onLayoutReady(() => void this.initializeActivity());
  }

  onunload(): void {
    this.dashboardRefresh = null;
  }

  // ── 设置 ─────────────────────────────────────────────────────

  async loadSettings(): Promise<void> {
    try {
      const raw = await this.loadData();
      this.settings = normalizeSettings(raw);
    } catch (err) {
      console.warn("[Orbit] 设置读取失败，已使用默认设置", err);
      this.settings = normalizeSettings(null);
    }
  }

  async saveSettings(): Promise<void> {
    // Serialize writes so simultaneous note events cannot overwrite newer history.
    this.settingsWrite = this.settingsWrite.catch(() => {}).then(() => this.saveData(this.settings));
    await this.settingsWrite;
  }

  refreshDashboardViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
      if (leaf.view instanceof DashboardView) leaf.view.scheduleRefresh();
    }
  }

  isActivityNote(path: string): boolean {
    return path.toLowerCase().endsWith(".md") && !this.statsService.isExcluded(path);
  }

  private async initializeActivity(): Promise<void> {
    const dashboard = this.settings.dashboard;
    if (!dashboard.activitySeeded) {
      seedActivity(dashboard.activityHistory, this.app.vault.getMarkdownFiles()
        .filter(f => this.isActivityNote(f.path))
        .map(f => ({ path: f.path, ctime: f.stat.ctime, mtime: f.stat.mtime })));
      dashboard.activitySeeded = true;
      await this.saveSettings();
    }
    this.refreshDashboardViews();
  }

  openSettingsTab(section?: SettingsSection): void {
    this.settingsTab.focusSection = section ?? null;
    // Obsidian 内部接口：打开设置并跳转到本插件的设置页
    const setting = (this.app as unknown as {
      setting: { open: () => void; openTabById: (id: string) => void };
    }).setting;
    if (setting) {
      setting.open();
      setting.openTabById(this.manifest.id);
    } else {
      new Notice("请通过「设置 → 第三方插件 → Orbit」打开设置页。");
    }
  }

  // ── 命令 ─────────────────────────────────────────────────────

  private registerCommands(): void {
    this.addCommand({
      id: "open-dashboard",
      name: "打开仪表盘",
      callback: () => void this.activateDashboard(),
    });

    this.addCommand({
      id: "open-today-note",
      name: "新建或打开今日笔记",
      callback: () => void this.openDailyNoteToday(),
    });

    this.addCommand({
      id: "create-dated-note",
      name: "创建指定日期的日记",
      callback: () => {
        new DatedNoteModal(this).open();
      },
    });

    this.addCommand({
      id: "git-sync",
      name: "数据备份与同步",
      callback: () => void this.triggerGitSync(),
    });
  }

  // ── Vault 事件：日记变更 → 刷新仪表盘 ─────────────────────────

  private registerVaultListeners(): void {
    const refresh = debounce(
      () => {
        this.refreshDashboardViews();
      },
      1500,
      true
    );

    const listener = (file: TAbstractFile) => {
      const folder = this.settings.dailyNotes.folder.trim();
      const path = file.path.replace(/\\/g, "/");
      this.statsService.invalidate(file.path);
      const isDaily = folder && (path.startsWith(folder.replace(/\\/g, "/") + "/") || path === folder);
      if (!isDaily || this.settings.dailyNotes.refreshDashboard) refresh();
    };

    this.registerEvent(this.app.vault.on("create", listener));
    this.registerEvent(this.app.vault.on("modify", listener));
    this.registerEvent(this.app.vault.on("delete", listener));
    this.registerEvent(this.app.vault.on("rename", listener));
    const track = (file: TAbstractFile) => {
      if (!(file instanceof TFile) || !this.isActivityNote(file.path)) return;
      if (recordActivity(this.settings.dashboard.activityHistory, file.path, formatDate(today(), "YYYY-MM-DD"))) {
        void this.saveSettings();
      }
      refresh();
    };
    this.registerEvent(this.app.vault.on("create", track));
    this.registerEvent(this.app.vault.on("modify", track));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const changed = renameActivityPath(this.settings.dashboard.activityHistory, oldPath, file.path);
      if (changed) void this.saveSettings();
      track(file);
    }));
  }

  // ── 仪表盘 ───────────────────────────────────────────────────

  async activateDashboard(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE);
    let leaf = existing[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
    this.dashboardRefresh = () => {
      for (const l of this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)) {
        const view = l.view;
        if (view instanceof DashboardView) view.scheduleRefresh();
      }
    };
  }

  // ── 日记 ─────────────────────────────────────────────────────

  async openDailyNoteToday(): Promise<void> {
    try {
      const result = await this.dailyNotes.createOrOpen(
        today(),
        this.settings.dailyNotes
      );
      DailyNotesService.notify(result);
    } catch (err) {
      new Notice(`日记操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async openDailyNoteForDate(date: OrbitDate): Promise<void> {
    try {
      const result = await this.dailyNotes.createOrOpen(date, this.settings.dailyNotes);
      DailyNotesService.notify(result);
    } catch (err) {
      new Notice(`日记操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ── Git 同步 ─────────────────────────────────────────────────

  async triggerGitSync(): Promise<void> {
    const git = this.settings.gitSync;
    if (!git.enabled) {
      new Notice("Git 同步未启用。请在设置中启用并配置私有仓库地址。");
      this.openSettingsTab("git");
      return;
    }
    if (this.gitSyncService.isSyncing) {
      new Notice("已有同步任务正在进行，请稍候。");
      return;
    }

    const urlCheck = validateRemoteUrl(git.remoteUrl);
    if (!urlCheck.ok) {
      new Notice(`远程仓库地址无效：${urlCheck.reason ?? "格式无法识别"}`);
      this.openSettingsTab("git");
      return;
    }

    new Notice("正在检查 Git 环境与本地变更…");
    const plan = await this.gitSyncService.probe();
    if (!plan.gitAvailable) {
      new Notice(
        `Git 环境不可用：${plan.warnings.join("；") || "未检测到 Git"}。本地数据未受影响。`,
        12000
      );
      return;
    }

    const needsConfirm =
      git.previewBeforeSync ||
      plan.needsInit ||
      plan.needsRemoteAdd ||
      plan.remoteMismatch ||
      plan.isFirstPush;

    let commitMessage = this.gitSyncService.renderCommitMessage(git.commitMessage);
    if (needsConfirm) {
      const modal = new SyncPreviewModal(
        this.app,
        plan,
        this.gitSyncService.renderCommitMessage(git.commitMessage)
      );
      const decision = await modal.open();
      if (!decision.confirmed) {
        new Notice("已取消同步，本地数据未受影响。");
        return;
      }
      commitMessage = this.gitSyncService.renderCommitMessage(
        decision.commitMessage.trim() || git.commitMessage
      );
    }

    new Notice("开始备份与同步…");
    const outcome = await this.gitSyncService.sync(plan, commitMessage, (progress) => {
      new Notice(progress.message, 4000);
    });

    if (outcome.success) {
      new Notice(outcome.message, 10000);
    } else {
      await this.gitSyncService.recordFailure(outcome);
      new Notice(
        `${outcome.message}\n阶段：${outcome.stage}\n${outcome.error}`,
        15000
      );
    }
    this.dashboardRefresh?.();
  }
}

/** 按指定日期创建日记的弹窗。 */
class DatedNoteModal extends Modal {
  private inputEl: HTMLInputElement | null = null;

  constructor(private readonly plugin: OrbitPlugin) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: "创建指定日期的日记" });

    const defaultDate = formatDate(today(), "YYYY-MM-DD");
    const desc = contentEl.createEl("p", {
      cls: "orbit-path-preview",
    });
    const updateDesc = (value: string) => {
      const parsed = parseDate(value);
      if (parsed) {
        const path = this.plugin.dailyNotes.getNotePath(
          parsed,
          this.plugin.settings.dailyNotes
        );
        desc.setText(
          `目标文件：${path}（${weekdayName(parsed)}）——已存在的文件只会打开，不会被覆盖`
        );
        desc.removeClass("is-error");
      } else {
        desc.setText("日期格式无效，请使用 YYYY-MM-DD 格式（如 2026-10-09）");
        desc.addClass("is-error");
      }
    };

    new Setting(contentEl)
      .setName("日期")
      .setDesc("格式 YYYY-MM-DD，支持闰年与跨月、跨年日期。")
      .addText((text) => {
        text.setPlaceholder(defaultDate).setValue(defaultDate);
        this.inputEl = text.inputEl;
        text.onChange((value) => updateDesc(value));
      });
    updateDesc(defaultDate);

    const buttons = contentEl.createEl("div", { cls: "orbit-modal-buttons" });
    buttons.createEl("button", { text: "取消" }).addEventListener("click", () => {
      this.close();
    });
    const confirm = buttons.createEl("button", {
      text: "创建 / 打开",
      cls: "mod-cta",
    });
    confirm.addEventListener("click", () => {
      const value = this.inputEl?.value.trim() ?? "";
      const parsed = parseDate(value);
      if (!parsed) {
        new Notice("日期格式无效，请使用 YYYY-MM-DD 格式");
        return;
      }
      this.close();
      void this.plugin.openDailyNoteForDate(parsed);
    });
  }

  onClose(): void {
    this.contentEl.empty();
    this.inputEl = null;
  }
}
