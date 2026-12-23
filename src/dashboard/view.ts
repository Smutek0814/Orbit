/**
 * Orbit 仪表盘视图。
 *
 * 区域：时间与日期 / 月历 / 年度活跃度热力图 / 笔记库统计 / 最近活动与快速操作。
 * 所有数据均来自真实笔记库；定时器与事件在视图关闭时正确清理。
 */

import { ItemView, Modal, Notice, WorkspaceLeaf, TFile, TFolder, normalizePath, setIcon } from "obsidian";
import type OrbitPlugin from "../main";
import {
  addMonths,
  formatDate,
  today,
  weekdayName,
  type OrbitDate,
} from "../shared/date";
import {
  buildMonthGrid,
  WEEKDAY_HEADERS,
  type CalendarCell,
} from "./calendar";
import {
  buildYearGrid,
  describeCell,
  normalizeThresholds,
  type HeatCell,
} from "./heatmap";
import type { DailyWordEntry, VaultStats } from "./stats";
import { activityCounts } from "./activity";

export const DASHBOARD_VIEW_TYPE = "orbit-dashboard-view";

export class DashboardView extends ItemView {
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private calendarYear = 0;
  private calendarMonth = 0;
  private heatYear = 0;
  private stats: VaultStats | null = null;
  private dailyWords = new Map<number, DailyWordEntry>();
  private destroyed = false;
  private refreshRunning = false;
  private refreshAgain = false;
  private heatRequest = 0;
  private calendarRequest = 0;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: OrbitPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return DASHBOARD_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Orbit 仪表盘";
  }

  getIcon(): string {
    return "layout-dashboard";
  }

  async onOpen(): Promise<void> {
    this.destroyed = false;
    const now = today();
    this.calendarYear = now.year;
    this.calendarMonth = now.month;
    this.heatYear = now.year;
    this.renderShell();
    this.startClock();
    await this.refreshData();
  }

  async onClose(): Promise<void> {
    this.destroyed = true;
    this.hideTooltip();
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.contentEl.empty();
  }

  /** 外部（日记创建/修改后）调用，节流刷新。 */
  scheduleRefresh(): void {
    if (this.destroyed) return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshData();
    }, 800);
  }

  // ── 骨架 ─────────────────────────────────────────────────────

  private renderShell(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("orbit-dashboard");

    // 1. 时间与日期
    const timeSection = root.createEl("section", { cls: "orbit-section orbit-time-section" });
    timeSection.createEl("div", { cls: "orbit-eyebrow", text: "ORBIT / YOUR PERSONAL SPACE" });
    timeSection.createEl("div", { cls: "orbit-clock", attr: { id: "orbit-clock" } });
    timeSection.createEl("div", { cls: "orbit-date-line", attr: { id: "orbit-date-line" } });

    // 快速操作（放在时间区下方，随开随用）
    const actions = root.createEl("section", { cls: "orbit-section" });
    actions.createEl("h3", { text: "快速操作" });
    const actionRow = actions.createEl("div", { cls: "orbit-actions" });
    this.addButton(actionRow, "新建/打开今日笔记", "calendar-check", () =>
      void this.plugin.openDailyNoteToday()
    );
    this.addButton(actionRow, "数据备份与同步", "upload-cloud", () =>
      void this.plugin.triggerGitSync()
    );
    this.addButton(actionRow, "Orbit 设置", "settings-2", () =>
      this.plugin.openSettingsTab()
    );

    // 2. 日历
    const calSection = root.createEl("section", { cls: "orbit-section" });
    const calHeader = calSection.createEl("div", { cls: "orbit-section-header" });
    calHeader.createEl("h3", { text: "日历", attr: { id: "orbit-cal-title" } });
    const calNav = calHeader.createEl("div", { cls: "orbit-nav" });
    this.addButton(calNav, "上个月", "chevron-left", () => {
      const d = addMonths({ year: this.calendarYear, month: this.calendarMonth, day: 1 }, -1);
      this.calendarYear = d.year;
      this.calendarMonth = d.month;
      void this.renderCalendar();
    });
    this.addButton(calNav, "今天", "calendar", () => {
      const t = today();
      this.calendarYear = t.year;
      this.calendarMonth = t.month;
      void this.renderCalendar();
    });
    this.addButton(calNav, "下个月", "chevron-right", () => {
      const d = addMonths({ year: this.calendarYear, month: this.calendarMonth, day: 1 }, 1);
      this.calendarYear = d.year;
      this.calendarMonth = d.month;
      void this.renderCalendar();
    });
    calSection.createEl("div", { cls: "orbit-calendar", attr: { id: "orbit-calendar" } });

    // 3. 热力图
    const heatSection = root.createEl("section", { cls: "orbit-section" });
    const heatHeader = heatSection.createEl("div", { cls: "orbit-section-header" });
    heatHeader.createEl("h3", { text: "记录活跃度", attr: { id: "orbit-heat-title" } });
    const heatNav = heatHeader.createEl("div", { cls: "orbit-nav" });
    this.addButton(heatNav, "上一年", "chevron-left", () => {
      this.heatYear--;
      void this.loadDailyWords();
    });
    this.addButton(heatNav, "今年", "calendar", () => {
      this.heatYear = today().year;
      void this.loadDailyWords();
    });
    this.addButton(heatNav, "下一年", "chevron-right", () => {
      this.heatYear++;
      void this.loadDailyWords();
    });
    heatSection.createEl("div", { cls: "orbit-heatmap-wrap", attr: { id: "orbit-heatmap" } });

    // 4. 笔记库统计
    const statsSection = root.createEl("section", { cls: "orbit-section" });
    statsSection.createEl("h3", { text: "笔记库统计" });
    statsSection.createEl("div", { cls: "orbit-stats", attr: { id: "orbit-stats" } });

    // 5. 最近活动
    const recentSection = root.createEl("section", { cls: "orbit-section" });
    recentSection.createEl("h3", { text: "最近活动" });
    recentSection.createEl("div", { cls: "orbit-recent", attr: { id: "orbit-recent" } });
  }

  private addButton(
    parent: HTMLElement,
    label: string,
    icon: string,
    onClick: () => void
  ): HTMLElement {
    const btn = parent.createEl("button", {
      cls: "orbit-btn",
    });
    setIcon(btn.createSpan({ cls: "orbit-button-icon" }), icon);
    btn.createSpan({ text: label });
    btn.addEventListener("click", onClick);
    return btn;
  }

  // ── 时钟 ─────────────────────────────────────────────────────

  private startClock(): void {
    const tick = () => {
      if (this.destroyed) return;
      const clockEl = this.contentEl.querySelector("#orbit-clock");
      const dateEl = this.contentEl.querySelector("#orbit-date-line");
      const now = new Date();
      const showSeconds = this.plugin.settings.dashboard.clockShowSeconds;
      const hh = pad(now.getHours());
      const mm = pad(now.getMinutes());
      const ss = pad(now.getSeconds());
      if (clockEl) {
        clockEl.textContent = showSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
      }
      if (dateEl) {
        const d: OrbitDate = {
          year: now.getFullYear(),
          month: now.getMonth() + 1,
          day: now.getDate(),
        };
        dateEl.textContent = `${formatDate(d, "YYYY年MM月DD日")}　${weekdayName(d)}`;
      }
    };
    tick();
    this.clockTimer = setInterval(tick, this.plugin.settings.dashboard.clockShowSeconds ? 1000 : 10000);
  }

  // ── 数据加载 ─────────────────────────────────────────────────

  private async refreshData(): Promise<void> {
    if (this.destroyed) return;
    if (this.refreshRunning) { this.refreshAgain = true; return; }
    this.refreshRunning = true;
    try { await Promise.all([
      this.loadStats(),
      this.loadDailyWords(),
      this.renderCalendar(),
    ]);
    if (!this.destroyed) { this.renderRecent(); }
    } finally {
      this.refreshRunning = false;
      if (this.refreshAgain && !this.destroyed) { this.refreshAgain = false; this.scheduleRefresh(); }
    }
  }

  private async loadStats(): Promise<void> {
    const el = this.contentEl.querySelector("#orbit-stats");
    if (el) el.textContent = "统计中…";
    try {
      this.stats = await this.plugin.statsService.computeStats((partial) => {
        if (this.destroyed) return;
        this.renderStats(partial);
      });
      if (!this.destroyed) this.renderStats(this.stats);
    } catch (err) {
      if (el) {
        el.textContent = `统计失败：${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  private async loadDailyWords(): Promise<void> {
    const request = ++this.heatRequest;
    if (this.plugin.settings.dashboard.activitySource === "vault") {
      await this.renderHeatmap();
      return;
    }
    const year = this.heatYear;
    const settings = this.plugin.settings.dailyNotes;
    const from: OrbitDate = { year, month: 1, day: 1 };
    const to: OrbitDate = { year, month: 12, day: 31 };
    try {
      const words = await this.plugin.statsService.computeDailyWords(
        settings.folder,
        from,
        to
      );
      if (request !== this.heatRequest || this.destroyed) return;
      this.dailyWords = words;
    } catch {
      if (request !== this.heatRequest || this.destroyed) return;
      this.dailyWords = new Map();
    }
    if (!this.destroyed) await this.renderHeatmap();
  }

  // ── 日历渲染 ─────────────────────────────────────────────────

  private async renderCalendar(): Promise<void> {
    const request = ++this.calendarRequest;
    const year = this.calendarYear, month = this.calendarMonth;
    const container = this.contentEl.querySelector("#orbit-calendar");
    const titleEl = this.contentEl.querySelector("#orbit-cal-title");
    if (!container) return;
    container.textContent = "";
    if (titleEl) {
      titleEl.textContent = `日历　${this.calendarYear}年${this.calendarMonth}月`;
    }

    const notePaths = await this.collectExistingNotes();
    if (this.destroyed || request !== this.calendarRequest) return;
    const grid = buildMonthGrid(year, month, today(), (date) => {
      const path = this.plugin.dailyNotes.getNotePath(date, this.plugin.settings.dailyNotes);
      return notePaths.has(path);
    });

    const table = container.createEl("div", { cls: "orbit-cal-grid" });
    const head = table.createEl("div", { cls: "orbit-cal-row orbit-cal-head" });
    for (const w of WEEKDAY_HEADERS) {
      head.createEl("div", { cls: "orbit-cal-cell", text: w });
    }

    for (const week of grid.weeks) {
      const row = table.createEl("div", { cls: "orbit-cal-row" });
      for (const cell of week) {
        this.renderCalendarCell(row, cell);
      }
    }
  }

  private renderCalendarCell(row: HTMLElement, cell: CalendarCell): void {
    const dayNum = cell.date.day;
    const cellEl = row.createEl("div", {
      cls:
        "orbit-cal-cell orbit-cal-day" +
        (cell.inMonth ? "" : " is-outside") +
        (cell.isToday ? " is-today" : ""),
    });
    if (cell.hasNote) cellEl.addClass("has-note");
    cellEl.createEl("span", { text: String(dayNum) });
    if (cell.hasNote) {
      cellEl.createEl("span", { cls: "orbit-cal-dot" });
    }
    const iso = formatDate(cell.date, "YYYY-MM-DD");
    cellEl.setAttribute("aria-label", iso + (cell.hasNote ? "（已有日记）" : ""));
    cellEl.setAttribute("role", "button");
    cellEl.tabIndex = 0;
    cellEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void this.openDailyForDate(cell.date); }
    });
    cellEl.addEventListener("click", () => void this.openDailyForDate(cell.date));
    if (cell.hasNote) {
      cellEl.addEventListener("contextmenu", (evt) => {
        evt.preventDefault();
        void this.openDailyForDate(cell.date);
      });
    }
  }

  private async collectExistingNotes(): Promise<Set<string>> {
    const settings = this.plugin.settings.dailyNotes;
    const result = new Set<string>();
    const rootPath = normalizePath(settings.folder.trim());
    if (!rootPath) return result;
    const root = this.app.vault.getAbstractFileByPath(rootPath);
    if (!(root instanceof TFolder)) return result;
    const walk = (folder: TFolder) => {
      for (const child of folder.children) {
        if (child instanceof TFolder) walk(child);
        else if (child instanceof TFile) result.add(child.path);
      }
    };
    walk(root);
    return result;
  }

  private async openDailyForDate(date: OrbitDate): Promise<void> {
    try {
      const result = await this.plugin.dailyNotes.createOrOpen(
        date,
        this.plugin.settings.dailyNotes
      );
      if (result.warnings.length > 0) {
        for (const w of result.warnings) new Notice(w, 8000);
      }
      this.scheduleRefresh();
    } catch (err) {
      new Notice(`打开日记失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ── 热力图渲染 ───────────────────────────────────────────────

  private async renderHeatmap(): Promise<void> {
    const container = this.contentEl.querySelector("#orbit-heatmap");
    const titleEl = this.contentEl.querySelector("#orbit-heat-title");
    if (!container) return;
    container.textContent = "";
    if (titleEl) {
      titleEl.textContent = `记录活跃度　${this.heatYear} 年`;
    }

    const wordByDay = new Map<number, number>();
    for (const [key, entry] of this.dailyWords) {
      wordByDay.set(key, entry.words);
    }
    const vaultMode = this.plugin.settings.dashboard.activitySource === "vault";
    const values = vaultMode ? activityCounts(this.plugin.settings.dashboard.activityHistory, this.heatYear, path => this.plugin.isActivityNote(path)) : new Map([...wordByDay].filter(([, words]) => words > 0));
    const thresholds = vaultMode ? [1, 3, 6] : normalizeThresholds(this.plugin.settings.dashboard.heatmapThresholds);
    const { weeks, monthLabels } = buildYearGrid(this.heatYear, values, thresholds);
    container.createEl("p", { cls: "orbit-hint", text: vaultMode
      ? "按每日新增或修改的 Markdown 笔记篇数统计，同日同篇去重；排除目录不计入。首次补齐仅依据创建时间和最后修改时间，之后保留逐日记录。点击格子查看笔记。"
      : "按日记文件日期统计当前正文总字数；不代表当天新增字数。" });
    container.createEl("p", { cls: "orbit-hint", text: `${this.heatYear} 年 · ${values.size} 个活跃日 · ${[...values.values()].reduce((sum, value) => sum + value, 0)} ${vaultMode ? "篇次记录" : "字"}` });

    const gridEl = container.createEl("div", { cls: "orbit-heat-grid" });
    gridEl.style.gridTemplateColumns = `repeat(${weeks.length}, 12px)`;
    const monthRow = gridEl.createEl("div", { cls: "orbit-heat-months" });
    monthRow.style.gridTemplateColumns = `repeat(${weeks.length}, 12px)`;
    for (const label of monthLabels) {
      const m = monthRow.createEl("span", {
        text: `${label.month}月`,
        cls: "orbit-heat-month",
      });
      m.style.gridColumn = String(label.weekIndex + 1);
    }

    for (const [index, week] of weeks.entries()) {
      const col = gridEl.createEl("div", { cls: "orbit-heat-week" });
      col.style.gridColumn = String(index + 1);
      for (const cell of week.cells) {
        this.renderHeatCell(col, cell);
      }
    }

    // 图例（等级数值直接来自阈值，保证颜色与数值一致）
    const legend = container.createEl("div", { cls: "orbit-heat-legend" });
    legend.createEl("span", { text: "少" });
    const t = thresholds;
    const unit = vaultMode ? "篇" : "字";
    const labels = ["无记录", `≤ ${t[0]} ${unit}`, `${t[0] + 1}-${t[1]} ${unit}`, `${t[1] + 1}-${t[2]} ${unit}`, `> ${t[2]} ${unit}`];
    for (let level = 0; level <= 4; level++) {
      const sq = legend.createEl("span", {
        cls: `orbit-heat-cell level-${level}`,
        attr: { title: labels[level], "aria-label": labels[level] },
      });
      void sq;
    }
    legend.createEl("span", { text: "多" });
  }

  private renderHeatCell(col: HTMLElement, cell: HeatCell): void {
    const cellEl = col.createEl("div", {
      cls:
        "orbit-heat-cell" +
        (cell.inYear ? ` level-${cell.level ?? 0}` : " level-empty"),
    });
    const vaultMode = this.plugin.settings.dashboard.activitySource === "vault";
    const desc = cell.inYear ? (vaultMode ? `${formatDate(cell.date, "YYYY-MM-DD")}：${cell.words} 篇笔记新增/修改` : describeCell(cell)) : "";
    if (cell.inYear) {
      cellEl.setAttribute("title", desc);
      cellEl.setAttribute("aria-label", desc);
      cellEl.setAttribute("role", "button");
      cellEl.tabIndex = 0;
      cellEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openHeatDate(cell.date); }
      });
      cellEl.addEventListener("click", () => this.openHeatDate(cell.date));
      cellEl.addEventListener("mouseenter", (evt) => {
        this.showTooltip(evt as MouseEvent, desc);
      });
      cellEl.addEventListener("mouseleave", () => this.hideTooltip());
    }
  }

  private tooltipEl: HTMLElement | null = null;

  private openHeatDate(date: OrbitDate): void {
    if (this.plugin.settings.dashboard.activitySource === "daily") { void this.openDailyForDate(date); return; }
    const iso = formatDate(date, "YYYY-MM-DD");
    const paths = (this.plugin.settings.dashboard.activityHistory[iso] ?? []).filter(path => this.plugin.isActivityNote(path));
    const modal = new Modal(this.app);
    modal.contentEl.createEl("h2", { text: `${iso} · ${paths.length} 篇记录` });
    if (!paths.length) modal.contentEl.createEl("p", { text: "这一天没有可用的活动记录。" });
    const list = modal.contentEl.createEl("ul", { cls: "orbit-recent-list" });
    for (const path of paths) {
      const exists = this.app.vault.getAbstractFileByPath(path) instanceof TFile;
      const row = list.createEl("li");
      if (exists) {
        const button = row.createEl("button", { text: path, cls: "orbit-btn" });
        button.addEventListener("click", () => { modal.close(); void this.openFile(path); });
      } else row.createEl("span", { text: `${path}（已删除，保留历史记录）` });
    }
    modal.open();
  }

  private showTooltip(evt: MouseEvent, text: string): void {
    if (!text) return;
    this.hideTooltip();
    const tip = document.body.createEl("div", {
      text,
      cls: "orbit-heat-tooltip",
    });
    const x = Math.min(evt.clientX + 12, window.innerWidth - 220);
    const y = Math.max(evt.clientY - 36, 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    this.tooltipEl = tip;
  }

  private hideTooltip(): void {
    if (this.tooltipEl) {
      this.tooltipEl.remove();
      this.tooltipEl = null;
    }
  }

  // ── 统计与最近活动 ───────────────────────────────────────────

  private renderStats(stats: VaultStats): void {
    const el = this.contentEl.querySelector("#orbit-stats");
    if (!el) return;
    el.textContent = "";
    const rows: Array<[string, string]> = [
      ["Markdown 笔记", `${stats.mdCount} 篇`],
      ["文件夹", `${stats.folderCount} 个`],
      ["附件文件", `${stats.attachmentCount} 个`],
      [
        "正文总字数",
        stats.wordsPending > 0
          ? `${stats.totalWords.toLocaleString()} 字（计算中，剩余 ${stats.wordsPending} 篇）`
          : `${stats.totalWords.toLocaleString()} 字`,
      ],
    ];
    for (const [label, value] of rows) {
      const item = el.createEl("div", { cls: "orbit-stat-item" });
      item.createEl("div", { cls: "orbit-stat-label", text: label });
      item.createEl("div", { cls: "orbit-stat-value", text: value });
    }
  }

  private renderRecent(): void {
    const el = this.contentEl.querySelector("#orbit-recent");
    if (!el) return;
    el.textContent = "";
    const recent = this.stats?.recentFiles ?? [];
    if (recent.length === 0) {
      el.createEl("p", { text: "暂无笔记。开始记录后，这里会显示最近新增或修改的笔记。" });
      return;
    }
    const list = el.createEl("ul", { cls: "orbit-recent-list" });
    for (const file of recent) {
      const item = list.createEl("li");
      const link = item.createEl("a", {
        text: file.name,
        cls: "orbit-recent-link",
      });
      link.addEventListener("click", () => void this.openFile(file.path));
      const date = new Date(file.mtime);
      item.createEl("span", {
        cls: "orbit-recent-time",
        text: `　${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
          date.getHours()
        )}:${pad(date.getMinutes())}`,
      });
    }
  }

  private async openFile(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
    } else {
      new Notice(`文件不存在：${path}`);
    }
  }
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
