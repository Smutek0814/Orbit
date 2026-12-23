/**
 * 同步预览确认弹窗：在实际执行前展示将要提交与推送的变更。
 */

import { App, Modal, Setting } from "obsidian";
import type { SyncPlan } from "./service";

export interface PreviewDecision {
  confirmed: boolean;
  commitMessage: string;
}

export class SyncPreviewModal extends Modal {
  private decision: PreviewDecision = { confirmed: false, commitMessage: "" };
  private resolveFn: ((d: PreviewDecision) => void) | null = null;

  constructor(
    app: App,
    private readonly plan: SyncPlan,
    private readonly defaultMessage: string
  ) {
    super(app);
  }

  open(): Promise<PreviewDecision> {
    super.open();
    return new Promise((resolve) => {
      this.resolveFn = resolve;
    });
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.resolveFn) {
      this.resolveFn(this.decision);
      this.resolveFn = null;
    }
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("orbit-sync-preview");
    contentEl.createEl("h2", { text: "数据备份与同步 — 变更预览" });

    contentEl.createEl("p", {
      text: `目标仓库：${this.plan.remoteUrl || this.plan.existingRemoteUrl || "（未配置）"}　分支：${
        this.plan.branch || "（待确定）"
      }`,
    });

    if (this.plan.needsInit) {
      this.addNotice("将在当前笔记库初始化新的本地 Git 仓库。");
    }
    if (this.plan.needsRemoteAdd) {
      this.addNotice("将新增远程仓库配置。");
    }
    if (this.plan.remoteMismatch) {
      this.addNotice(
        "注意：设置中的仓库地址与本地记录的远程地址不一致，继续将更新本地远程配置。"
      );
    }
    if (this.plan.isFirstPush) {
      this.addNotice(
        "这是首次推送：远程仓库中的内容将被本地提交补充。请仔细确认下列文件不应包含隐私或敏感信息。"
      );
    }

    const changes = this.plan.changes;
    contentEl.createEl("h3", {
      text: `将要提交的变更（${changes.length} 个文件）`,
    });
    if (changes.length === 0) {
      contentEl.createEl("p", { text: "没有检测到本地变更，不会创建空提交。" });
    } else {
      const list = contentEl.createEl("ul", { cls: "orbit-change-list" });
      const maxShow = 200;
      for (const change of changes.slice(0, maxShow)) {
        list.createEl("li", {
          text: `[${change.status}] ${change.path}`,
        });
      }
      if (changes.length > maxShow) {
        list.createEl("li", {
          text: `…… 以及另外 ${changes.length - maxShow} 个文件`,
        });
      }
    }

    if (this.plan.ignoreAdditions.length > 0) {
      contentEl.createEl("h3", {
        text: `将向 .gitignore 补充的排除规则（${this.plan.ignoreAdditions.length} 条）`,
      });
      const igList = contentEl.createEl("ul", { cls: "orbit-change-list" });
      for (const rule of this.plan.ignoreAdditions) {
        igList.createEl("li", { text: rule });
      }
      contentEl.createEl("p", {
        text: "只追加缺失规则，不会修改 .gitignore 中已有的任何内容。",
      });
    }

    for (const warning of this.plan.warnings) {
      this.addNotice(warning);
    }

    let message = this.defaultMessage;
    new Setting(contentEl)
      .setName("提交说明")
      .setDesc("支持 {{date}} 与 {{time}} 变量")
      .addText((text) => {
        text.setValue(message).onChange((value) => {
          message = value;
        });
      });

    const buttons = contentEl.createEl("div", { cls: "orbit-modal-buttons" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => {
      this.decision = { confirmed: false, commitMessage: "" };
      this.close();
    });
    const confirmBtn = buttons.createEl("button", {
      text: changes.length === 0 ? "仍然执行" : "确认并同步",
      cls: "mod-cta",
    });
    confirmBtn.addEventListener("click", () => {
      this.decision = { confirmed: true, commitMessage: message };
      this.close();
    });
  }

  private addNotice(text: string): void {
    this.contentEl.createEl("div", {
      text,
      cls: "orbit-sync-warning",
    });
  }
}
