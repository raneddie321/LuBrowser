import type { BookmarkEntry, SearchEngineId, TabSnapshot } from '../../main/types';

export class OvenOmnibox extends HTMLElement {
  private inputEl!: HTMLInputElement;
  private schemeEl!: HTMLSpanElement;
  private engineEl!: HTMLSelectElement;
  private starBtn!: HTMLButtonElement;
  private currentTab: TabSnapshot | null = null;
  private isBookmarked = false;

  public connectedCallback(): void {
    this.innerHTML = `
      <div class="omnibox-shell">
        <span class="omnibox-scheme-badge is-oven" id="omnibox-scheme">OVEN</span>
        <input
          id="omnibox-input"
          class="omnibox-input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="Search or enter address — try oven://extensions"
        />
        <select id="search-engine-select" class="engine-select" title="Default Search Engine">
          <option value="duckduckgo">DDG</option>
          <option value="google">Google</option>
          <option value="brave">Brave</option>
          <option value="startpage">Startpage</option>
        </select>
        <button id="bookmark-star-btn" class="bookmark-star-btn" title="Bookmark this page">★</button>
      </div>
    `;

    this.inputEl = this.querySelector('#omnibox-input') as HTMLInputElement;
    this.schemeEl = this.querySelector('#omnibox-scheme') as HTMLSpanElement;
    this.engineEl = this.querySelector('#search-engine-select') as HTMLSelectElement;
    this.starBtn = this.querySelector('#bookmark-star-btn') as HTMLButtonElement;

    this.inputEl.addEventListener('focus', () => {
      this.inputEl.select();
    });

    this.inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const val = this.inputEl.value.trim();
        if (val) {
          void window.oven.navigate(val);
          this.inputEl.blur();
        }
      } else if (ev.key === 'Escape' && this.currentTab) {
        this.syncInputValue(this.currentTab.url);
        this.inputEl.blur();
      }
    });

    this.engineEl.addEventListener('change', () => {
      const engine = this.engineEl.value as SearchEngineId;
      void window.oven.updateSettings({ searchEngine: engine });
    });

    this.starBtn.addEventListener('click', () => {
      if (!this.currentTab || !this.currentTab.url || this.currentTab.url === 'oven://newtab') return;
      this.dispatchEvent(
        new CustomEvent('oven-toggle-bookmark', {
          bubbles: true,
          detail: {
            title: this.currentTab.title || this.currentTab.url,
            url: this.currentTab.url,
            favicon: this.currentTab.favicon,
          },
        })
      );
    });
  }

  public focusAndSelect(): void {
    this.inputEl?.focus();
    this.inputEl?.select();
  }

  public updateState(
    activeTab: TabSnapshot | null,
    searchEngine: SearchEngineId,
    bookmarks: BookmarkEntry[]
  ): void {
    this.currentTab = activeTab;
    if (this.engineEl && this.engineEl.value !== searchEngine) {
      this.engineEl.value = searchEngine;
    }

    const url = activeTab?.url ?? '';
    this.isBookmarked = Boolean(url && bookmarks.some((b) => b.url === url));
    this.starBtn?.classList.toggle('is-bookmarked', this.isBookmarked);

    if (document.activeElement !== this.inputEl) {
      this.syncInputValue(url);
    }

    this.updateSchemeBadge(url);
  }

  private syncInputValue(url: string): void {
    if (!this.inputEl) return;
    if (url === 'oven://newtab' || url === 'oven://newtab/' || url === 'about:blank') {
      this.inputEl.value = '';
    } else if (url.startsWith('oven://') && url.endsWith('/')) {
      this.inputEl.value = url.slice(0, -1);
    } else {
      this.inputEl.value = url;
    }
  }

  private updateSchemeBadge(url: string): void {
    if (!this.schemeEl) return;
    this.schemeEl.className = 'omnibox-scheme-badge';
    if (!url || url.startsWith('oven://')) {
      this.schemeEl.textContent = 'OVEN';
      this.schemeEl.classList.add('is-oven');
    } else if (url.startsWith('https://')) {
      this.schemeEl.textContent = 'HTTPS';
      this.schemeEl.classList.add('is-secure');
    } else if (url.startsWith('chrome-extension://')) {
      this.schemeEl.textContent = 'EXT';
      this.schemeEl.classList.add('is-oven');
    } else if (url.startsWith('http://')) {
      this.schemeEl.textContent = 'HTTP';
    } else {
      this.schemeEl.textContent = 'WEB';
    }
  }
}

if (!customElements.get('oven-omnibox')) {
  customElements.define('oven-omnibox', OvenOmnibox);
}
