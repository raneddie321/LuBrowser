import type { TabSnapshot } from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function monogramForTab(tab: TabSnapshot): string {
  if (tab.url.startsWith('oven://extensions')) return 'EX';
  if (tab.url.startsWith('oven://history')) return 'HI';
  if (tab.url.startsWith('oven://')) return 'OV';
  try {
    const host = new URL(tab.url).hostname.replace(/^www\./, '');
    return (host[0] ?? 'W').toUpperCase();
  } catch {
    return 'W';
  }
}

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
        const monogram = escapeHtml(monogramForTab(tab));
        const faviconHtml = tab.favicon
          ? `<img class="tab-favicon" src="${escapeHtml(tab.favicon)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="tab-favicon-fallback" style="display:none;">${monogram}</span>`
          : `<span class="tab-favicon-fallback">${monogram}</span>`;

        const audioBtnHtml =
          tab.audible || tab.muted
            ? `<button class="tab-micro-btn audio-btn" data-action="mute" data-tab-id="${escapeHtml(tab.id)}" title="${
                tab.muted ? 'Unmute tab' : 'Tab playing audio (protected from Cool Down) — click to mute'
              }">${tab.muted ? '🔇' : '🔊'}</button>`
            : '';

        const cooledBadgeHtml = tab.discarded
          ? `<span class="tab-cooled-badge" title="Cooled / Sleeping tab — 0 MB live renderer (${tab.freedMemoryMB} MB freed). Click to wake.">❄</span>`
          : '';

        const dirtyDotHtml =
          !tab.discarded && tab.hasUnsavedInput
            ? `<span class="tab-dirty-dot" title="Active form input detected — protected from auto Cool Down"></span>`
            : '';

        const hoverActionsHtml = !tab.pinned || this.vertical
          ? `<span class="tab-hover-actions">
              <button class="tab-micro-btn" data-action="pin" data-tab-id="${escapeHtml(tab.id)}" title="${
                tab.pinned ? 'Unpin tab' : 'Pin tab (never auto-cooled)'
              }">${tab.pinned ? '◈' : '◇'}</button>
              ${
                !isActive && !tab.discarded && !tab.pinned
                  ? `<button class="tab-micro-btn" data-action="cool" data-tab-id="${escapeHtml(
                      tab.id
                    )}" title="Cool Down tab immediately">❄</button>`
                  : ''
              }
            </span>`
          : '';

        const closeBtnHtml =
          !tab.pinned || this.vertical
            ? `<button class="tab-micro-btn" data-action="close" data-tab-id="${escapeHtml(tab.id)}" title="Close tab (Ctrl+W)">✕</button>`
            : '';

        const tooltipParts = [tab.title || tab.url];
        if (tab.discarded) tooltipParts.push(`Cooled (${tab.freedMemoryMB} MB saved)`);
        else if (tab.memoryMB > 0) tooltipParts.push(`${tab.memoryMB} MB RAM`);
        if (tab.pinned) tooltipParts.push('Pinned');

        const badgesInner = [dirtyDotHtml, cooledBadgeHtml, audioBtnHtml, hoverActionsHtml, closeBtnHtml]
          .map((s) => s.trim())
          .filter(Boolean)
          .join('');

        return `
          <div class="${classes}" data-tab-id="${escapeHtml(tab.id)}" title="${escapeHtml(tooltipParts.join(' · '))}">
            ${faviconHtml}
            ${showTitle ? `<span class="tab-title">${escapeHtml(tab.title || 'New Tab')}</span>` : ''}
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
        }" title="New Tab (Ctrl+T)">+</button>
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
        } else if (action === 'pin' && tabId) {
          void window.oven.togglePinTab(tabId);
        } else if (action === 'mute' && tabId) {
          void window.oven.toggleMuteTab(tabId);
        } else if (action === 'cool' && tabId) {
          void window.oven.coolDownTab(tabId);
        }
      });
    });
  }
}

if (!customElements.get('oven-tab-strip')) {
  customElements.define('oven-tab-strip', OvenTabStrip);
}
