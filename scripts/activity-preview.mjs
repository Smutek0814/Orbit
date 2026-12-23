import { build } from 'esbuild';
import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
const project = path.resolve(import.meta.dirname, '..');
const vault = process.argv[2];
if (!vault) throw new Error('Usage: node scripts/activity-preview.mjs <vault> [--serve]');
const out = path.join(project, 'artifacts/activity-preview');
await mkdir(out, { recursive: true });
await build({ entryPoints: [path.join(project, 'src/dashboard/activity.ts'), path.join(project, 'src/settings/types.ts')], bundle: true, platform: 'node', format: 'cjs', outdir: out });
const require = createRequire(import.meta.url);
const { seedActivity, activityCounts } = require(path.join(out, 'dashboard/activity.js'));
const { normalizeSettings } = require(path.join(out, 'settings/types.js'));
const settings = normalizeSettings(JSON.parse(await readFile(path.join(vault, '.obsidian/plugins/orbit/data.json'), 'utf8')));
const files = [];
async function scan(dir) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, file.name);
    const rel = path.relative(vault, full).replaceAll('\\', '/');
    if (settings.dashboard.statsExcludeFolders.some(p => rel === p || rel.startsWith(p + '/'))) continue;
    if (file.isDirectory()) await scan(full);
    else if (file.name.endsWith('.md')) {
      const info = await stat(full);
      files.push({ path: rel, ctime: info.birthtimeMs, mtime: info.mtimeMs });
    }
  }
}
await scan(vault);
seedActivity(settings.dashboard.activityHistory, files);
settings.dashboard.activitySource = 'vault';
await writeFile(path.join(out, 'activity-settings.json'), JSON.stringify(settings));
console.log(JSON.stringify({ files: files.length, year2026: [...activityCounts(settings.dashboard.activityHistory, 2026)] }));
await build({ entryPoints: [path.join(project, 'scripts/activity-preview-entry.ts')], bundle: true, format: 'esm', target: 'es2022', outfile: path.join(out, 'activity-app.js'), alias: { obsidian: path.join(project, 'scripts/preview-obsidian.mjs') } });
const css = await readFile(path.join(project, 'styles.css'), 'utf8');
await writeFile(path.join(out, 'activity.html'), `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>Orbit 记录活跃度 · 验证</title><style>:root { --interactive-accent:#a43869; --text-accent:#a43869; --text-normal:#342e38; --text-muted:#756c79; --background-primary:#fffcfe; --background-secondary:#f6eff4; --background-modifier-border:#e8dde4; --font-ui-small:13px; --font-ui-smaller:11px; --font-ui-medium:16px; --size-4-1:4px; --size-4-2:8px; --size-4-3:12px; --size-4-4:16px; --size-2-2:4px; --radius-s:8px; --radius-m:12px; } * { box-sizing:border-box } body { font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:var(--text-normal); background:var(--background-primary); margin:0 } button { cursor:pointer } dialog { border:1px solid #e8dde4; border-radius:12px;max-height:80vh;overflow:auto } ${css}</style><main id="workspace"></main><div id="notice"></div><script type="module" src="/activity-app.js"></script></html>`);
if (process.argv.includes('--serve')) createServer(async (req, res) => {
  const name = { '/': 'activity.html', '/activity-app.js': 'activity-app.js', '/activity-settings.json': 'activity-settings.json' }[req.url];
  if (!name) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8');
  res.end(await readFile(path.join(out, name)));
}).listen(4174, '127.0.0.1', () => console.log('Activity preview: http://127.0.0.1:4174'));
