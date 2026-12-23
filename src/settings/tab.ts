/**
 * Orbit 设置页：通用 / 仪表盘 / 日记 / Git 同步。
 */

import { Notice, PluginSettingTab, Setting } from "obsidian";
import type OrbitPlugin from "../main";
import { DEFAULT_HEATMAP_THRESHOLDS } from "./types";
import { validateRemoteUrl } from "../git-sync/gitignore";

export type SettingsSection = "general" | "dashboard" | "daily" | "git";

export class OrbitSettingTab extends PluginSettingTab {
  /** 允许命令直接跳转到指定分区 */
  focusSection: SettingsSection | null = null;

  constructor(app: ConstructorParameters<typeof PluginSettingTab>[0], private readonly plugin: OrbitPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("orbit-settings");

    containerEl.createEl("h2", { text: "Orbit 设置" });
    containerEl.createEl("p", {
      cls: "orbit-settings-desc",
      text: "所有配置保存后立即生效并持久化；路径均相对于笔记库根目录。",
    });

    this.renderGeneral(containerEl);
    this.renderDailyNotes(containerEl);
    this.renderDashboard(containerEl);
    this.renderGitSync(containerEl);

    if (this.focusSection) {
      const map: Record<SettingsSection, string> = {
        general: "orbit-setting-general",
        daily: "orbit-setting-daily",
        dashboard: "orbit-setting-dashboard",
        git: "orbit-setting-git",
      };
      const target = containerEl.querySelector(`#${map[this.focusSection]}`);
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      this.focusSection = null;
    }
  }

  private sectionId(el: HTMLElement, id: string, title: string): HTMLElement {
    const section = el.createEl("section", { cls: "orbit-settings-section" });
    section.setAttribute("id", id);
    section.createEl("h3", { text: title });
    return section;
  }

  // ── 通用 ─────────────────────────────────────────────────────

  private renderGeneral(containerEl: HTMLElement): void {
    const section = this.sectionId(containerEl, "orbit-setting-general", "通用设置");
    new Setting(section)
      .setName("界面语言")
      .setDesc("当前版本仅提供简体中文界面。")
      .addText((text) => {
        text.setValue("简体中文").setDisabled(true);
      });
  }

  // ── 日记 ─────────────────────────────────────────────────────

  private renderDailyNotes(containerEl: HTMLElement): void {
    const section = this.sectionId(containerEl, "orbit-setting-daily", "日记设置");
    const daily = this.plugin.settings.dailyNotes;

    const pathPreview = section.createEl("div", { cls: "orbit-path-preview" });
    const updatePreview = () => {
      try {
        const sample = this.plugin.dailyNotes.getNotePath(
          { year: 2026, month: 10, day: 9 },
          this.plugin.settings.dailyNotes
        );
        pathPreview.setText(`路径示例：${sample}`);
        pathPreview.removeClass("is-error");
      } catch (err) {
        pathPreview.setText(
          `日期格式无效：${err instanceof Error ? err.message : String(err)}`
        );
        pathPreview.addClass("is-error");
      }
    };

    new Setting(section)
      .setName("日记存储目录")
      .setDesc("日记所在的文件夹，不存在时会自动创建。")
      .addText((text) => {
        text
          .setPlaceholder("Daily")
          .setValue(daily.folder)
          .onChange(async (value) => {
            daily.folder = value.trim();
            await this.plugin.saveSettings();
            updatePreview();
          });
      });

    new Setting(section)
      .setName("文件名日期格式")
      .setDesc("支持 YYYY、YY、MM、M、DD、D 标记，例如 YYYY-MM-DD。")
      .addText((text) => {
        text
          .setPlaceholder("YYYY-MM-DD")
          .setValue(daily.filenameFormat)
          .onChange(async (value) => {
            daily.filenameFormat = value.trim();
            await this.plugin.saveSettings();
            updatePreview();
          });
      });

    new Setting(section)
      .setName("日记目录结构")
      .setDesc("按日期生成子目录的格式，留空表示平铺存放。例如 YYYY/MM 或 YYYY-MM。")
      .addText((text) => {
        text
          .setPlaceholder("（留空 = 平铺）")
          .setValue(daily.subdirectoryFormat)
          .onChange(async (value) => {
            daily.subdirectoryFormat = value.trim();
            await this.plugin.saveSettings();
            updatePreview();
          });
      });

    new Setting(section)
      .setName("默认日记模板路径")
      .setDesc(
        "模板支持 {{date}}、{{time}}、{{weekday}}、{{year}}、{{month}}、{{day}} 变量；模板不存在时使用内置默认模板。"
      )
      .addText((text) => {
        text
          .setPlaceholder("Templates/Daily Note.md")
          .setValue(daily.templatePath)
          .onChange(async (value) => {
            daily.templatePath = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(section)
      .setName("创建后自动打开")
      .setDesc("新建日记后立即在编辑器中打开。")
      .addToggle((toggle) => {
        toggle.setValue(daily.autoOpen).onChange(async (value) => {
          daily.autoOpen = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(section)
      .setName("创建后刷新仪表盘统计")
      .setDesc("日记创建或修改后自动更新日历与热力图。")
      .addToggle((toggle) => {
        toggle.setValue(daily.refreshDashboard).onChange(async (value) => {
          daily.refreshDashboard = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(section)
      .setName("创建今日日记")
      .setDesc("立即按当前设置创建或打开今日笔记。")
      .addButton((btn) => {
        btn.setButtonText("新建或打开今日笔记").onClick(() => {
          void this.plugin.openDailyNoteToday();
        });
      });

    updatePreview();
  }

  // ── 仪表盘 ───────────────────────────────────────────────────

  private renderDashboard(containerEl: HTMLElement): void {
    const section = this.sectionId(
      containerEl,
      "orbit-setting-dashboard",
      "仪表盘设置"
    );
    const dashboard = this.plugin.settings.dashboard;
    new Setting(section)
      .setName("记录活跃度统计来源")
      .setDesc("全库模式按每日新增/修改的笔记篇数统计；日记模式按日期文件正文总字数统计。")
      .addDropdown(dropdown => dropdown.addOption("vault", "全库笔记新增/修改").addOption("daily", "每日日记字数")
        .setValue(dashboard.activitySource).onChange(async value => {
          dashboard.activitySource = value === "daily" ? "daily" : "vault";
          await this.plugin.saveSettings();
          this.plugin.refreshDashboardViews();
        }));

    const thresholdsStr = (dashboard.heatmapThresholds.length
      ? dashboard.heatmapThresholds
      : DEFAULT_HEATMAP_THRESHOLDS
    ).join(", ");

    new Setting(section)
      .setName("热力图等级阈值")
      .setDesc(
        "仅用于日记字数模式，例如 50, 200, 500；全库篇数模式固定使用 1、3、6 篇分级。"
      )
      .addText((text) => {
        text.setValue(thresholdsStr).onChange(async (value) => {
          const parts = value
            .split(/[,，\s]+/)
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n) && n >= 0)
            .sort((a, b) => a - b);
          dashboard.heatmapThresholds =
            parts.length > 0 ? parts.slice(0, 3) : [...DEFAULT_HEATMAP_THRESHOLDS];
          await this.plugin.saveSettings();
          this.plugin.refreshDashboardViews();
        });
      });

    new Setting(section)
      .setName("统计排除目录")
      .setDesc("每行一个目录（相对于笔记库根目录），这些目录不计入笔记库统计。")
      .addTextArea((area) => {
        area
          .setPlaceholder(".obsidian\n.trash\n.git")
          .setValue(dashboard.statsExcludeFolders.join("\n"))
          .onChange(async (value) => {
            dashboard.statsExcludeFolders = value
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
            this.plugin.statsService.invalidateAll();
            this.plugin.refreshDashboardViews();
          });
      });

    new Setting(section)
      .setName("时钟显示秒")
      .setDesc("关闭后时钟每分钟更新一次，降低刷新频率。")
      .addToggle((toggle) => {
        toggle.setValue(dashboard.clockShowSeconds).onChange(async (value) => {
          dashboard.clockShowSeconds = value;
          await this.plugin.saveSettings();
        });
      });
  }

  // ── Git 同步 ─────────────────────────────────────────────────

  private renderGitSync(containerEl: HTMLElement): void {
    const section = this.sectionId(containerEl, "orbit-setting-git", "Git 同步设置");
    const git = this.plugin.settings.gitSync;

    const statusEl = section.createEl("div", { cls: "orbit-git-status" });
    const renderStatus = () => {
      statusEl.textContent = "";
      const rows: Array<[string, string]> = [
        ["最后同步时间", git.lastSyncTime || "（从未同步）"],
        ["最后结果", git.lastSyncResult || "—"],
      ];
      for (const [label, value] of rows) {
        const row = statusEl.createEl("div", { cls: "orbit-git-status-row" });
        row.createEl("span", { cls: "orbit-git-status-label", text: label });
        row.createEl("span", { text: value });
      }
      if (git.lastSyncError) {
        statusEl.createEl("div", {
          cls: "orbit-git-status-error",
          text: `错误信息：${git.lastSyncError}`,
        });
      }
    };

    new Setting(section)
      .setName("启用 Git 同步")
      .setDesc("仅在桌面端可用。同步必须由你主动点击触发，插件绝不自动提交或推送。")
      .addToggle((toggle) => {
        toggle.setValue(git.enabled).onChange(async (value) => {
          git.enabled = value;
          await this.plugin.saveSettings();
        });
      });

    const urlSetting = new Setting(section)
      .setName("私有 GitHub 仓库地址")
      .setDesc(
        "支持 HTTPS（https://github.com/用户/仓库.git）或 SSH（git@github.com:用户/仓库.git）。凭据由系统 Git 凭据管理器处理，插件不存储任何凭据。"
      )
      .addText((text) => {
        text
          .setPlaceholder("git@github.com:user/private-repo.git")
          .setValue(git.remoteUrl)
          .onChange(async (value) => {
            git.remoteUrl = value.trim();
            await this.plugin.saveSettings();
            urlSetting.descEl.setText(urlHint(git.remoteUrl));
          });
      });
    urlSetting.descEl.setText(urlHint(git.remoteUrl));

    new Setting(section)
      .setName("远程名称")
      .setDesc("默认 origin。")
      .addText((text) => {
        text
          .setPlaceholder("origin")
          .setValue(git.remoteName)
          .onChange(async (value) => {
            git.remoteName = value.trim() || "origin";
            await this.plugin.saveSettings();
          });
      });

    new Setting(section)
      .setName("默认提交说明")
      .setDesc("支持 {{date}}、{{time}} 变量。")
      .addText((text) => {
        text
          .setPlaceholder("Orbit 备份：{{date}} {{time}}")
          .setValue(git.commitMessage)
          .onChange(async (value) => {
            git.commitMessage = value.trim() || "Orbit 备份：{{date}} {{time}}";
            await this.plugin.saveSettings();
          });
      });

    new Setting(section)
      .setName("同步前预览变更")
      .setDesc("同步前列出将要提交的文件并要求确认（首次推送始终需要确认）。")
      .addToggle((toggle) => {
        toggle.setValue(git.previewBeforeSync).onChange(async (value) => {
          git.previewBeforeSync = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(section)
      .setName("自动维护 .gitignore")
      .setDesc(
        "向 .gitignore 补充缺失的排除规则；只追加、不修改已有内容。不会整体排除 .obsidian 目录。"
      )
      .addToggle((toggle) => {
        toggle.setValue(git.manageGitignore).onChange(async (value) => {
          git.manageGitignore = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(section)
      .setName("备份排除规则")
      .setDesc("每行一条 gitignore 规则，用于排除缓存、临时文件与敏感配置。")
      .addTextArea((area) => {
        area
          .setPlaceholder(".obsidian/workspace.json\n.trash/\nnode_modules/")
          .setValue(git.excludePatterns.join("\n"))
          .onChange(async (value) => {
            git.excludePatterns = value.split("\n").map((s) => s.trim()).filter(Boolean);
            await this.plugin.saveSettings();
          });
      });

    new Setting(section)
      .setName("查看仓库状态")
      .setDesc("只读检测本地 Git 仓库、分支与远程配置。")
      .addButton((btn) => {
        btn.setButtonText("检查仓库状态").onClick(async () => {
          const plan = await this.plugin.gitSyncService.probe();
          const lines = [
            `Git：${plan.gitAvailable ? plan.gitVersion : "不可用"}`,
            `笔记库：${plan.vaultPath || "（无法获取）"}`,
            `本地仓库：${plan.isRepo ? "已初始化" : "未初始化"}`,
            `当前分支：${plan.branch || "（未知）"}`,
            `远程地址：${plan.existingRemoteUrl || "（未配置）"}`,
            `待提交变更：${plan.changes.length} 个文件`,
          ];
          if (plan.warnings.length > 0) {
            lines.push("", "提示：", ...plan.warnings.map((w) => `• ${w}`));
          }
          new Notice(lines.join("\n"), 15000);
          renderStatus();
        });
      });

    new Setting(section)
      .setName("数据备份与同步")
      .setDesc("立即执行完整的备份与同步流程（检查 → 预览 → 提交 → 获取远程 → 推送）。")
      .addButton((btn) => {
        btn.setButtonText("立即备份与同步")
          .setCta()
          .onClick(() => {
            void this.plugin.triggerGitSync();
          });
      });

    renderStatus();
  }
}

function urlHint(url: string): string {
  if (!url.trim()) {
    return "支持 HTTPS 或 SSH 地址。凭据由系统 Git 凭据管理器处理，插件不存储任何凭据。";
  }
  const check = validateRemoteUrl(url);
  return check.ok
    ? "地址格式校验通过。凭据由系统 Git 凭据管理器处理，插件不存储任何凭据。"
    : `地址格式问题：${check.reason ?? "无法识别"}`;
}
