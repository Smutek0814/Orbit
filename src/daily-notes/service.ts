/**
 * 日记系统：路径生成、模板渲染与创建/打开。
 *
 * 数据安全约定：
 *  - 已存在的日记一律直接打开，绝不覆盖正文；
 *  - 模板缺失时回退内置模板并明确提示；
 *  - 目录不存在时安全创建；
 *  - 路径冲突或写入失败时保留现有文件并给出可理解的错误信息。
 */

import { App, normalizePath, Notice, TFile, TFolder } from "obsidian";
import { formatDate, isValidDate, type OrbitDate } from "../shared/date";
import {
  DEFAULT_DAILY_TEMPLATE,
  renderTemplate,
} from "../shared/template";
import type { DailyNoteSettings } from "../settings/types";

export type OpenMode = "create-or-open" | "create-only";

export interface DailyNoteResult {
  file: TFile;
  created: boolean;
  warnings: string[];
}

export class DailyNotesService {
  constructor(private readonly app: App) {}

  /** 根据日期与设置生成日记的相对路径（含 .md）。 */
  getNotePath(date: OrbitDate, settings: DailyNoteSettings): string {
    const name = formatDate(date, settings.filenameFormat);
    let sub = "";
    if (settings.subdirectoryFormat.trim()) {
      sub = formatDate(date, settings.subdirectoryFormat.trim());
    }
    const folder = settings.folder.trim();
    const parts = [folder, sub, `${name}.md`].filter((p) => p && p.length > 0);
    return normalizePath(parts.join("/"));
  }

  /** 查找已存在的日记文件。 */
  findExisting(date: OrbitDate, settings: DailyNoteSettings): TFile | null {
    const path = this.getNotePath(date, settings);
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? file : null;
  }

  /**
   * 创建或打开指定日期的日记。
   * 文件已存在时直接打开，不修改正文。
   */
  async createOrOpen(
    date: OrbitDate,
    settings: DailyNoteSettings
  ): Promise<DailyNoteResult> {
    if (!isValidDate(date.year, date.month, date.day)) {
      throw new Error("日期非法，无法创建日记");
    }
    const warnings: string[] = [];
    const existing = this.findExisting(date, settings);
    if (existing) {
      if (settings.autoOpen) await this.openFile(existing);
      return { file: existing, created: false, warnings };
    }

    const path = this.getNotePath(date, settings);
    const { content, warnings: templateWarnings } = await this.buildContent(
      date,
      settings
    );
    warnings.push(...templateWarnings);

    await this.ensureFolder(parentOf(path));
    let file: TFile;
    try {
      file = await this.app.vault.create(path, content);
    } catch (err) {
      // 极端情况下的竞态（文件刚刚被创建）：退回打开已存在文件
      const raced = this.findExisting(date, settings);
      if (raced) {
        warnings.push("目标文件在创建瞬间已存在，已改为打开现有文件。");
        if (settings.autoOpen) await this.openFile(raced);
        return { file: raced, created: false, warnings };
      }
      throw new Error(
        `创建日记失败（${path}）：${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (settings.autoOpen) await this.openFile(file);
    return { file, created: true, warnings };
  }

  /** 读取模板并渲染正文。 */
  private async buildContent(
    date: OrbitDate,
    settings: DailyNoteSettings
  ): Promise<{ content: string; warnings: string[] }> {
    const warnings: string[] = [];
    let template = DEFAULT_DAILY_TEMPLATE;
    const templatePath = settings.templatePath.trim();
    if (templatePath) {
      const normalized = normalizePath(templatePath);
      const abstract = this.app.vault.getAbstractFileByPath(normalized);
      if (abstract instanceof TFile) {
        try {
          template = await this.app.vault.read(abstract);
        } catch (err) {
          warnings.push(
            `模板读取失败，已使用内置默认模板：${
              err instanceof Error ? err.message : String(err)
            }`
          );
          template = DEFAULT_DAILY_TEMPLATE;
        }
      } else {
        warnings.push(
          `未找到模板文件「${normalized}」，已使用内置默认模板（可在设置中修改模板路径）。`
        );
      }
    }

    const now = new Date();
    const rendered = renderTemplate(template, {
      date,
      hour: now.getHours(),
      minute: now.getMinutes(),
      second: now.getSeconds(),
    });
    if (rendered.unknownVariables.length > 0) {
      warnings.push(
        `模板中存在未识别的变量，已保留原文：${rendered.unknownVariables.join("、")}`
      );
    }
    return { content: rendered.content, warnings };
  }

  /** 安全创建目录（含多级）。 */
  async ensureFolder(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (!normalized || normalized === "." || normalized === "/") return;
    const existing = this.app.vault.getAbstractFileByPath(normalized);
    if (existing instanceof TFolder) return;
    if (existing instanceof TFile) {
      throw new Error(`路径冲突：「${normalized}」已存在同名文件`);
    }
    // 逐级创建，兼容不同 Obsidian 版本的 createFolder 行为
    const segments = normalized.split("/").filter(Boolean);
    let current = "";
    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg;
      const node = this.app.vault.getAbstractFileByPath(current);
      if (node instanceof TFile) {
        throw new Error(`路径冲突：「${current}」已存在同名文件`);
      }
      if (!node) {
        try {
          await this.app.vault.createFolder(current);
        } catch (err) {
          // 并发创建等竞态：确认存在即可
          const again = this.app.vault.getAbstractFileByPath(current);
          if (!(again instanceof TFolder)) {
            throw new Error(
              `创建目录失败（${current}）：${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }
    }
  }

  private async openFile(file: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
  }

  /** 创建/打开后提示。 */
  static notify(result: DailyNoteResult): void {
    if (result.created) {
      new Notice(`已创建日记：${result.file.path}`);
    } else {
      new Notice(`已打开日记：${result.file.path}`);
    }
    for (const w of result.warnings) {
      new Notice(w, 8000);
    }
  }
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}
