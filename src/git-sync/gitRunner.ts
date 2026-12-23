/**
 * Git 命令执行器。
 *
 * 安全约定：
 *  - 一律使用参数数组执行（execFile），绝不拼接 shell 命令字符串；
 *  - 不设置 shell，用户提供的路径/地址只能作为单个参数传递；
 *  - 所有输出在返回前做敏感信息脱敏；
 *  - 桌面端延迟加载 child_process，移动端安全降级。
 */

export interface GitResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  /** 已脱敏的错误输出（ok=false 时使用） */
  error: string;
}

interface ExecFileFn {
  (
    file: string,
    args: string[],
    options: {
      cwd: string;
      encoding: "utf8";
      windowsHide: boolean;
      timeout: number;
      maxBuffer: number;
      shell: false;
      env?: Record<string, string>;
    },
    callback: (
      error: Error | null,
      stdout: string | Buffer,
      stderr: string | Buffer
    ) => void
  ): void;
}

/** 脱敏：隐藏 URL 内嵌凭据、常见令牌与 Authorization 头。 */
export function sanitize(text: string): string {
  let out = text;
  // URL 内嵌凭据 https://user:token@host → https://***@host
  out = out.replace(/(\w+:\/\/)[^\s/@:]+:[^\s/@]+@/g, "$1***@");
  // Authorization 头整行脱敏、Bearer 令牌
  out = out.replace(/(authorization[:=]\s*).*$/gim, "$1***");
  out = out.replace(/(bearer\s+)\S+/gi, "$1***");
  out = out.replace(/(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, "$1***");
  out = out.replace(/(xox[baprs]-)[A-Za-z0-9-]+/g, "$1***");
  // SSH 私钥块
  out = out.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    "***PRIVATE KEY***"
  );
  return out;
}

/**
 * 延迟加载 child_process。
 * Obsidian 桌面端具备 Node 环境；移动端没有，此时返回 null，
 * 调用方应禁用 Git 功能并给出明确提示。
 */
function loadExecFile(): ExecFileFn | null {
  try {
    // 通过变量间接引用，避免打包器静态解析；运行时才真正 require
    const nodeRequire: ((id: string) => unknown) | undefined =
      typeof require === "function" ? require : undefined;
    if (!nodeRequire) return null;
    const cp = nodeRequire("child_process") as { execFile?: ExecFileFn } | null;
    return cp && typeof cp.execFile === "function" ? cp.execFile : null;
  } catch {
    return null;
  }
}

export class GitRunner {
  private execFile: ExecFileFn | null = null;
  private probed = false;

  /**
   * @param injectedExec 可选的执行函数注入点（测试用）。
   *   生产环境不传，延迟加载 child_process；移动端安全降级为 null。
   */
  constructor(injectedExec: ExecFileFn | null = null) {
    if (injectedExec) {
      this.execFile = injectedExec;
      this.probed = true;
    }
  }

  /** 当前环境是否可以执行 Git 命令（桌面端 Node 环境）。 */
  isSupported(): boolean {
    if (!this.probed) {
      this.execFile = loadExecFile();
      this.probed = true;
    }
    return this.execFile !== null;
  }

  /**
   * 执行 git 子命令。
   * args 中的每一项都是独立参数，永远不会进入 shell 解析。
   */
  async run(cwd: string, args: string[], timeoutMs = 30000): Promise<GitResult> {
    if (!this.isSupported() || !this.execFile) {
      return {
        ok: false,
        code: null,
        stdout: "",
        stderr: "",
        error: "当前运行环境无法执行 Git 命令（Orbit 的 Git 同步仅支持 Obsidian 桌面端）",
      };
    }
    const execFile = this.execFile;
    return new Promise<GitResult>((resolve) => {
      execFile(
        "git",
        args,
        {
          cwd,
          encoding: "utf8",
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 32 * 1024 * 1024,
          shell: false,
          // 保持用户环境（PATH、凭据管理器相关变量）
          env: processEnv(),
        },
        (error, stdout, stderr) => {
          const outStr = String(stdout ?? "");
          const errStr = String(stderr ?? "");
          if (error) {
            const code =
              typeof (error as { code?: unknown }).code === "number"
                ? ((error as unknown as { code: number }).code)
                : null;
            const killed = (error as { killed?: boolean }).killed === true;
            const rawMessage = error.message || errStr || "未知错误";
            resolve({
              ok: false,
              code,
              stdout: outStr,
              stderr: errStr,
              error: sanitize(
                killed
                  ? `Git 命令超时（${Math.round(timeoutMs / 1000)}s）：git ${args[0] ?? ""}`
                  : `git ${args[0] ?? ""} 执行失败：${rawMessage}`
              ),
            });
            return;
          }
          resolve({
            ok: true,
            code: 0,
            stdout: outStr,
            stderr: errStr,
            error: "",
          });
        }
      );
    });
  }
}

function processEnv(): Record<string, string> | undefined {
  try {
    const p: unknown = typeof process !== "undefined" ? process : undefined;
    const env = (p as { env?: Record<string, string> } | undefined)?.env;
    return env ? { ...env } : undefined;
  } catch {
    return undefined;
  }
}

export interface ChangeEntry {
  /** 文件路径（仓库相对路径） */
  path: string;
  /** git status 的两列状态码 */
  status: string;
}

/** 解析 `git status --porcelain` 输出。 */
export function parsePorcelain(output: string): ChangeEntry[] {
  const entries: ChangeEntry[] = [];
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const status = line.slice(0, 2);
    let path = line.slice(3);
    if (!path.trim()) continue;
    // rename 形式：R  old -> new
    const arrow = path.indexOf(" -> ");
    if (arrow !== -1) path = path.slice(arrow + 4);
    path = path.trim().replace(/^"(.*)"$/, "$1");
    entries.push({ path, status: status.trim() || "??" });
  }
  return entries;
}
