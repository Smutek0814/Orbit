// Minimal host for exercising Orbit views outside the desktop app.
export class ItemView {
  constructor(leaf) { this.app = leaf.app; this.contentEl = document.querySelector('#workspace'); }
}
export class TFile {}
export class TFolder {}
export const normalizePath = path => path.replaceAll('\\', '/');
export class Modal {
  constructor(app) { this.app = app; this.contentEl = document.createElement('div'); this.overlay = document.createElement('dialog'); this.overlay.append(this.contentEl); }
  open() { document.body.append(this.overlay); this.overlay.showModal(); this.onOpen(); }
  close() { this.onClose(); this.overlay.close(); this.overlay.remove(); }
}
export class Notice { constructor(message) { document.querySelector('#notice').textContent = message; } }
export function setIcon(element) { element.textContent = '↗'; element.setAttribute('aria-hidden', 'true'); }
export const MarkdownRenderer = { async render(_app, text, element) { element.textContent = text; element.style.whiteSpace = 'pre-wrap'; } };

HTMLElement.prototype.createEl = function(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.cls) el.className = options.cls;
  if (options.text !== undefined) el.textContent = options.text;
  for (const [key, value] of Object.entries(options.attr || {})) el.setAttribute(key, value);
  for (const key of ['type', 'value', 'placeholder']) if (options[key] !== undefined) el[key] = options[key];
  this.append(el); return el;
};
HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
HTMLElement.prototype.createSpan = function(options) { return this.createEl('span', options); };
HTMLElement.prototype.empty = function() { this.replaceChildren(); };
HTMLElement.prototype.addClass = function(cls) { this.classList.add(cls); };
