import type { TabSnapshot } from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fallbackIconSvg(tab: TabSnapshot): string {
  if (tab.url.startsWith('oven://extensions')) {
    return `<span class="tab-favicon-svg"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M6.5 2.5a1.5 1.5 0 0 1 3 0V4h2.5a1 1 0 0 1 1 1v2.5h-1.2a1.3 1.3 0 1 0 0 2.6H13V12.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H6.5V2.5z"/></svg></span>`;
  }
  if (tab.url.startsWith('oven://history')) {
    return `<span class="tab-favicon-svg"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.2"/></svg></span>`;
  }
  if (tab.url.startsWith('oven://newtab') || !tab.url) {
    return `<span class="tab-favicon-svg"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/></svg></span>`;
  }
  return `<span class="tab-favicon-svg"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><circle cx="8" cy="8" r="5.5"/><path d="M2.7 8h10.6M8 2.5c1.6 1.5 2.3 3.4 2.3 5.5S9.6 12 8 13.5M8 2.5C6.4 4 5.7 5.9 5.7 8S6.4 12 8 13.5"/></svg></span>`;
}

const SNOWFLAKE_SVG = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 2v12M2.8 5l10.4 6M13.2 5L2.8 11"/></svg>`;
const CLOSE_SVG = `<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 3l6 6M9 3L3 9"/></svg>`;
const AUDIO_ON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h2.8L9.5 3.5v9L5.8 9.5H3z"/><path d="M11.8 5.8a3.2 3.2 0 0 1 0 4.4"/></svg>`;
const AUDIO_OFF_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.5h2.8L9.5 3.5v9L5.8 9.5H3z"/><path d="M11.5 6.2l3 3.6M14.5 6.2l-3 3.6"/></svg>`;
const PLUS_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>`;

export class OvenTabStrip extends HTMLElement {
  private tabs: TabSnapshot[] = [];
  private activeTabId: string | null = null;
  private vertical = false;

  public connectedCallback(): void {
    this.vertical = this.hasAttribute('vertical');
    this.render();
  }

  public update(tabs: TabSnapshot[], activeTabId: string | null): void {
    this.tabs = tabs;
    this.activeTabId = activeTabId;
    this.render();
  }

  private render(): void {
    const itemsHtml = this.tabs
      .map((tab) => {
        const isActive = tab.id === this.activeTabId;
        const classes = [
          'tab-item',
          isActive ? 'is-active' : '',
          tab.pinned ? 'is-pinned' : '',
          tab.discarded ? 'is-discarded' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const showTitle = !tab.pinned || this.vertical;
        const fallback = fallbackIconSvg(tab);
        const faviconHtml = tab.favicon
          ? `<img class="tab-favicon" src="${escapeHtml(tab.favicon)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="tab-favicon-svg" style="display:none;"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><circle cx="8" cy="8" r="5.5"/></svg></span>`
          : fallback;

        const audioBtnHtml =
          tab.audible || tab.muted
            ? `<button class="tab-audio-btn" data-action="mute" data-tab-id="${escapeHtml(tab.id)}" title="${
                tab.muted ? 'Unmute tab' : 'Playing audio — click to mute'
              }">${tab.muted ? AUDIO_OFF_SVG : AUDIO_ON_SVG}</button>`
            : '';

        const cooledIconHtml = tab.discarded
          ? `<span class="tab-cooled-icon" title="Sleeping tab — 0 MB RAM (${tab.freedMemoryMB} MB saved). Click to wake.">${SNOWFLAKE_SVG}</span>`
          : '';

        const dirtyDotHtml =
          !tab.discarded && tab.hasUnsavedInput
            ? `<span class="tab-dirty-dot" title="Unsaved form input — protected from sleeping"></span>`
            : '';

        const closeBtnHtml =
          !tab.pinned || this.vertical
            ? `<button class="tab-close-btn" data-action="close" data-tab-id="${escapeHtml(tab.id)}" title="Close tab" aria-label="Close tab">${CLOSE_SVG}</button>`
            : '';

        const displayTitle =
          tab.url === 'oven://newtab' || tab.url === 'oven://newtab/'
            ? 'New Tab'
            : tab.title || tab.url;

        const tooltipParts = [displayTitle];
        if (tab.discarded) tooltipParts.push(`Sleeping (${tab.freedMemoryMB} MB saved)`);
        else if (tab.memoryMB > 0) tooltipParts.push(`${tab.memoryMB} MB`);
        if (tab.pinned) tooltipParts.push('Pinned');
        tooltipParts.push('Right-click for options');

        const badgesInner = [dirtyDotHtml, cooledIconHtml, audioBtnHtml, closeBtnHtml]
          .filter(Boolean)
          .join('');

        return `
          <div class="${classes}" data-tab-id="${escapeHtml(tab.id)}" title="${escapeHtml(tooltipParts.join(' · '))}">
            ${faviconHtml}
            ${showTitle ? `<span class="tab-title">${escapeHtml(displayTitle)}</span>` : ''}
            ${badgesInner ? `<span class="tab-badges">${badgesInner}</span>` : ''}
          </div>
        `;
      })
      .join('');

    this.innerHTML = `
      <div class="tab-strip-inner">
        ${itemsHtml}
        <button class="new-tab-btn" data-action="new-tab" id="${
          this.vertical ? 'sidebar-new-tab-btn' : 'top-new-tab-btn'
        }" title="New Tab (Ctrl+T)" aria-label="New Tab">${PLUS_SVG}</button>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.querySelectorAll<HTMLElement>('.tab-item').forEach((el) => {
      const tabId = el.dataset.tabId;
      if (!tabId) return;

      el.addEventListener('click', (ev) => {
        const actionBtn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
        if (actionBtn) return;
        void window.oven.selectTab(tabId);
      });

      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        void window.oven.showTabContextMenu(tabId);
      });

      el.addEventListener('auxclick', (ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          void window.oven.closeTab(tabId);
        }
      });
    });

    this.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const action = btn.dataset.action;
        const tabId = btn.dataset.tabId;
        if (action === 'new-tab') {
          void window.oven.createTab('oven://newtab', true);
        } else if (action === 'close' && tabId) {
          void window.oven.closeTab(tabId);
        } else if (action === 'mute' && tabId) {
          void window.oven.toggleMuteTab(tabId);
        }
      });
    });
  }
}

if (!customElements.get('oven-tab-strip')) {
  customElements.define('oven-tab-strip', OvenTabStrip);
}
