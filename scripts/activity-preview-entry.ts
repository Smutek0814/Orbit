import { DashboardView } from "../src/dashboard/view";
import { TFile } from "obsidian";
const settings = await (await fetch('/activity-settings.json')).json();
const app = { vault: { getAbstractFileByPath: (path: string) => path.endsWith('.md') ? new TFile() : null }, workspace: {} };
const plugin = {
  app, settings,
  dailyNotes: { getNotePath: (date: { year: number; month: number; day: number }) => `日记/${date.year}-${date.month}-${date.day}.md` },
  isActivityNote: (path: string) => path.endsWith('.md'),
  statsService: {
    async computeStats() { return { mdCount: 0, folderCount: 0, attachmentCount: 0, totalWords: 0, wordsPending: 0, recentFiles: [] }; },
  },
  openDailyNoteToday() {}, openSettingsTab() {}, triggerGitSync() {},
};
const view = new DashboardView({ app } as never, plugin as never);
await view.onOpen();
