import { normalizeActivityHistory, type ActivityHistory } from "../dashboard/activity";
/**
 * 插件设置：类型定义、默认值、加载合并与校验。
 */

export interface DailyNoteSettings {
  /** 日记存储目录（相对笔记库根目录） */
  folder: string;
  /** 文件名日期格式，如 YYYY-MM-DD */
  filenameFormat: string;
  /** 子目录结构格式（空 = 平铺），如 YYYY/MM */
  subdirectoryFormat: string;
  /** 模板文件路径 */
  templatePath: string;
  /** 创建后是否自动打开 */
  autoOpen: boolean;
  /** 创建/修改日记后是否刷新仪表盘统计 */
  refreshDashboard: boolean;
}

export interface GitSyncSettings {
  /** 是否启用 Git 同步 */
  enabled: boolean;
  /** 远程仓库地址（HTTPS 或 SSH） */
  remoteUrl: string;
  /** 远程名称，默认 origin */
  remoteName: string;
  /** 默认提交说明 */
  commitMessage: string;
  /** 同步前是否预览变更 */
  previewBeforeSync: boolean;
  /** 排除规则（追加到 .gitignore 的行） */
  excludePatterns: string[];
  /** 是否允许插件安全合并 .gitignore（只追加缺失规则） */
  manageGitignore: boolean;
  /** 最后一次同步时间（ISO 字符串，仅展示用） */
  lastSyncTime: string;
  /** 最后一次同步结果 */
  lastSyncResult: string;
  /** 最后一次错误信息（已脱敏） */
  lastSyncError: string;
}

export interface DashboardSettings {
  activitySource: "vault" | "daily";
  activityHistory: ActivityHistory;
  activitySeeded: boolean;
  /** 热力图等级阈值（升序，最多 4 个），如 [50, 200, 500] */
  heatmapThresholds: number[];
  /** 统计排除目录（相对笔记库根目录，支持多行） */
  statsExcludeFolders: string[];
  /** 时钟是否显示秒 */
  clockShowSeconds: boolean;
}

export interface OrbitSettings {
  general: {
    /** 界面提示使用的语言（当前仅 zh-CN） */
    language: "zh-CN";
  };
  dashboard: DashboardSettings;
  dailyNotes: DailyNoteSettings;
  gitSync: GitSyncSettings;
}

export const DEFAULT_EXCLUDE_PATTERNS: string[] = [
  ".obsidian/workspace.json",
  ".obsidian/workspace-mobile.json",
  ".obsidian/cache",
  ".obsidian/plugins/*/data.json.bak",
  ".trash/",
  "node_modules/",
  ".env",
  ".env.*",
  "*.log",
  ".DS_Store",
  "Thumbs.db",
];

export const DEFAULT_HEATMAP_THRESHOLDS: number[] = [50, 200, 500];

export const DEFAULT_SETTINGS: OrbitSettings = {
  general: {
    language: "zh-CN",
  },
  dashboard: {
    activitySource: "vault",
    activityHistory: {},
    activitySeeded: false,
    heatmapThresholds: [...DEFAULT_HEATMAP_THRESHOLDS],
    statsExcludeFolders: [".obsidian", ".trash", ".git"],
    clockShowSeconds: true,
  },
  dailyNotes: {
    folder: "Daily",
    filenameFormat: "YYYY-MM-DD",
    subdirectoryFormat: "",
    templatePath: "Templates/Daily Note.md",
    autoOpen: true,
    refreshDashboard: true,
  },
  gitSync: {
    enabled: false,
    remoteUrl: "",
    remoteName: "origin",
    commitMessage: "Orbit 备份：{{date}} {{time}}",
    previewBeforeSync: true,
    excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
    manageGitignore: true,
    lastSyncTime: "",
    lastSyncResult: "",
    lastSyncError: "",
  },
};

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/**
 * 将读取到的原始设置与默认值合并，容忍旧版本/损坏的字段。
 * 无效值一律回退默认值，绝不因设置损坏导致插件无法启动。
 */
export function normalizeSettings(raw: unknown): OrbitSettings {
  const out: OrbitSettings = {
    general: { ...DEFAULT_SETTINGS.general },
    dashboard: { ...DEFAULT_SETTINGS.dashboard, activityHistory: {} },
    dailyNotes: { ...DEFAULT_SETTINGS.dailyNotes },
    gitSync: { ...DEFAULT_SETTINGS.gitSync },
  };
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;

  const general = r["general"];
  if (typeof general === "object" && general !== null) {
    const g = general as Record<string, unknown>;
    if (g["language"] === "zh-CN") out.general.language = "zh-CN";
  }

  const dashboard = r["dashboard"];
  if (typeof dashboard === "object" && dashboard !== null) {
    const d = dashboard as Record<string, unknown>;
    if (d["activitySource"] === "daily") out.dashboard.activitySource = "daily";
    out.dashboard.activityHistory = normalizeActivityHistory(d["activityHistory"]);
    out.dashboard.activitySeeded = d["activitySeeded"] === true;
    const rawThresholds = d["heatmapThresholds"];
    if (Array.isArray(rawThresholds)) {
      // 容错：过滤掉非数字项，排序后最多取 3 个
      const thresholds = (rawThresholds as unknown[])
        .filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0)
        .sort((a, b) => a - b)
        .slice(0, 3);
      if (thresholds.length > 0) out.dashboard.heatmapThresholds = thresholds;
    }
    if (isStringArray(d["statsExcludeFolders"])) {
      out.dashboard.statsExcludeFolders = d["statsExcludeFolders"].map((s) =>
        s.trim()
      ).filter(Boolean);
    }
    if (typeof d["clockShowSeconds"] === "boolean") {
      out.dashboard.clockShowSeconds = d["clockShowSeconds"];
    }
  }

  const daily = r["dailyNotes"];
  if (typeof daily === "object" && daily !== null) {
    const d = daily as Record<string, unknown>;
    if (typeof d["folder"] === "string") out.dailyNotes.folder = d["folder"].trim();
    if (typeof d["filenameFormat"] === "string" && d["filenameFormat"].trim()) {
      out.dailyNotes.filenameFormat = d["filenameFormat"].trim();
    }
    if (typeof d["subdirectoryFormat"] === "string") {
      out.dailyNotes.subdirectoryFormat = d["subdirectoryFormat"].trim();
    }
    if (typeof d["templatePath"] === "string") {
      out.dailyNotes.templatePath = d["templatePath"].trim();
    }
    if (typeof d["autoOpen"] === "boolean") out.dailyNotes.autoOpen = d["autoOpen"];
    if (typeof d["refreshDashboard"] === "boolean") {
      out.dailyNotes.refreshDashboard = d["refreshDashboard"];
    }
  }

  const git = r["gitSync"];
  if (typeof git === "object" && git !== null) {
    const g = git as Record<string, unknown>;
    if (typeof g["enabled"] === "boolean") out.gitSync.enabled = g["enabled"];
    if (typeof g["remoteUrl"] === "string") out.gitSync.remoteUrl = g["remoteUrl"].trim();
    if (typeof g["remoteName"] === "string" && g["remoteName"].trim()) {
      out.gitSync.remoteName = g["remoteName"].trim();
    }
    if (typeof g["commitMessage"] === "string" && g["commitMessage"].trim()) {
      out.gitSync.commitMessage = g["commitMessage"];
    }
    if (typeof g["previewBeforeSync"] === "boolean") {
      out.gitSync.previewBeforeSync = g["previewBeforeSync"];
    }
    if (isStringArray(g["excludePatterns"])) {
      out.gitSync.excludePatterns = g["excludePatterns"];
    }
    if (typeof g["manageGitignore"] === "boolean") {
      out.gitSync.manageGitignore = g["manageGitignore"];
    }
    if (typeof g["lastSyncTime"] === "string") out.gitSync.lastSyncTime = g["lastSyncTime"];
    if (typeof g["lastSyncResult"] === "string") {
      out.gitSync.lastSyncResult = g["lastSyncResult"];
    }
    if (typeof g["lastSyncError"] === "string") {
      out.gitSync.lastSyncError = g["lastSyncError"];
    }
  }

  return out;
}
