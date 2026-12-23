/**
 * 笔记库统计服务：Markdown 数量、文件夹、附件、总字数与近期活动。
 *
 * 性能约定：
 *  - 字数按「路径 + 修改时间」缓存，文件未变化时不重复计算；
 *  - 全库扫描只在缓存失效时发生；
 *  - 统计排除指定目录（如 .obsidian、.trash、.git）。
 */

import { App, TFile, TFolder, normalizePath, Vault } from "obsidian";
import { countVisibleCharacters } from "../shared/markdown";
import { parseDate, type OrbitDate } from "../shared/date";

export interface VaultStats {
  mdCount: number;
  folderCount: number;
  attachmentCount: number;
  totalWords: number;
  /** 字数仍在计算中的文件数（用于渐进展示） */
  wordsPending: number;
  recentFiles: Array<{
    path: string;
    name: string;
    mtime: number;
    ctime: number;
  }>;
}

export interface DailyWordEntry {
  date: OrbitDate;
  words: number;
  /** 当日日记文件路径 */
  path: string;
}

interface WordCacheEntry {
  mtime: number;
  words: number;
}

export class VaultStatsService {
  private wordCache = new Map<string, WordCacheEntry>();
  /** 日记字数按日期缓存（key: YYYYMMDD） */
  private dailyCache = new Map<number, { mtime: number; words: number; path: string }>();

  constructor(
    private readonly app: App,
    private readonly getExcludeFolders: () => string[]
  ) {}

  /** 文件是否位于排除目录中。 */
  isExcluded(path: string): boolean {
    const normalized = normalizePath(path);
    for (const folder of this.getExcludeFolders()) {
      const f = normalizePath(folder.trim());
      if (!f) continue;
      if (normalized === f || normalized.startsWith(f + "/")) return true;
    }
    return false;
  }

  /** 变更事件时调用，使单个文件的缓存失效。 */
  invalidate(path: string): void {
    this.wordCache.delete(path);
    for (const [key, entry] of this.dailyCache) {
      if (entry.path === path) {
        this.dailyCache.delete(key);
        break;
      }
    }
  }

  /** 全量失效（设置变更时）。 */
  invalidateAll(): void {
    this.wordCache.clear();
    this.dailyCache.clear();
  }

  private collectFiles(): { md: TFile[]; folders: number; attachments: number } {
    const vault: Vault = this.app.vault;
    const md: TFile[] = [];
    let folders = 0;
    let attachments = 0;

    const walk = (folder: TFolder): void => {
      for (const child of folder.children) {
        if (this.isExcluded(child.path)) continue;
        if (child instanceof TFolder) {
          folders++;
          walk(child);
        } else if (child instanceof TFile) {
          if (child.extension.toLowerCase() === "md") {
            md.push(child);
          } else {
            attachments++;
          }
        }
      }
    };

    walk(vault.getRoot());
    return { md, folders, attachments };
  }

  /**
   * 计算笔记库统计。
   * @param onProgress 每处理一批文件回调一次（用于渐进展示）
   */
  async computeStats(onProgress?: (stats: VaultStats) => void): Promise<VaultStats> {
    const { md, folders, attachments } = this.collectFiles();
    const stats: VaultStats = {
      mdCount: md.length,
      folderCount: folders,
      attachmentCount: attachments,
      totalWords: 0,
      wordsPending: md.length,
      recentFiles: [],
    };

    stats.recentFiles = md
      .map((f) => ({ path: f.path, name: f.basename, mtime: f.stat.mtime, ctime: f.stat.ctime }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, 8);

    const batchSize = 40;
    for (let i = 0; i < md.length; i += batchSize) {
      const batch = md.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (file) => {
          try {
            stats.totalWords += await this.wordCount(file);
          } catch {
            // 单篇读取失败不影响整体统计
          } finally {
            stats.wordsPending--;
          }
        })
      );
      onProgress?.({ ...stats });
    }

    return stats;
  }

  /** 单文件可见字数（带缓存）。 */
  private async wordCount(file: TFile): Promise<number> {
    const cached = this.wordCache.get(file.path);
    if (cached && cached.mtime === file.stat.mtime) return cached.words;
    const content = await this.app.vault.cachedRead(file);
    const words = countVisibleCharacters(content);
    this.wordCache.set(file.path, { mtime: file.stat.mtime, words });
    return words;
  }

  /**
   * 统计指定日期范围内每日日记的可见字数。
   * 仅扫描日记目录；文件名中的严格日期决定归属日期。
   */
  async computeDailyWords(
    dailyFolder: string,
    from: OrbitDate,
    to: OrbitDate
  ): Promise<Map<number, DailyWordEntry>> {
    const result = new Map<number, DailyWordEntry>();
    const folderPath = normalizePath(dailyFolder.trim());
    if (!folderPath) return result;
    const root = this.app.vault.getAbstractFileByPath(folderPath);
    if (!(root instanceof TFolder)) return result;

    const files: TFile[] = [];
    const walk = (folder: TFolder): void => {
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          walk(child);
        } else if (child instanceof TFile && child.extension.toLowerCase() === "md") {
          files.push(child);
        }
      }
    };
    walk(root);

    const fromKey = dateToKey(from);
    const toKey = dateToKey(to);

    for (const file of files) {
      const date = parseDate(file.basename);
      if (!date) continue;
      const key = dateToKey(date);
      if (key < fromKey || key > toKey) continue;

      const cached = this.dailyCache.get(key);
      if (cached && cached.mtime === file.stat.mtime && cached.path === file.path) {
        result.set(key, { date, words: cached.words, path: file.path });
        continue;
      }
      try {
        const content = await this.app.vault.cachedRead(file);
        const words = countVisibleCharacters(content);
        this.dailyCache.set(key, { mtime: file.stat.mtime, words, path: file.path });
        result.set(key, { date, words, path: file.path });
      } catch {
        // 忽略单篇失败
      }
    }
    return result;
  }
}

function dateToKey(d: OrbitDate): number {
  return d.year * 10000 + d.month * 100 + d.day;
}
