import type { BookmarkEntry, SearchEngineId, TabSnapshot } from '../../main/types';

const ENGINE_LABELS: Record<SearchEngineId, string> = {
  duckduckgo: 'DuckDuckGo',
  google: 'Google',
  brave: 'Brave Search',
  startpage: 'Startpage',
};

const ICON_SEARCH = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7.2" cy="7.2" r="4.5"/><path d="M10.7 10.7L13.8 13.8"/></svg>`;
const ICON_LOCK = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>`;
const ICON_GLOBE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.5"/><path d="M2.6 8h10.8M8 2.5c1.5 1.5 2.2 3.4 2.2 5.5S9.5 12 8 13.5M8 2.5C6.5 4 5.8 5.9 5.8 8S6.5 12 8 13.5"/></svg>`;
const STAR_OUTLINE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.4l4-.6z"/></svg>`;
const STAR_FILLED = `<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.4l4-.6z"/></svg>`;

export class OvenOmnibox extends HTMLElement {
  private inputEl!: HTMLInputElement;
  private iconEl!: HTMLSpanElement;
  private starBtn!: HTMLButtonElement;
  private currentTab: TabSnapshot | null = null;
  private isBookmarked = false;

  public connectedCallback(): void {
    this.innerHTML = `
      <div class="omnibox-shell">
        <span class="omnibox-icon" id="omnibox-icon">${ICON_SEARCH}</span>
        <input
          id="omnibox-input"
          class="omnibox-input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="Search or enter website name"
        />
        <button id="bookmark-star-btn" class="bookmark-star-btn" title="Bookmark this page" aria-label="Bookmark">
          ${STAR_OUTLINE}
        </button>
      </div>
    `;

    this.inputEl = this.querySelector('#omnibox-input') as HTMLInputElement;
    this.iconEl = this.querySelector('#omnibox-icon') as HTMLSpanElement;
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

    this.starBtn.addEventListener('click', () => {
      if (!this.currentTab || !this.currentTab.url || this.currentTab.url.startsWith('oven://newtab')) return;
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
    if (this.inputEl) {
      this.inputEl.placeholder = `Search ${ENGINE_LABELS[searchEngine]} or enter address`;
    }

    const url = activeTab?.url ?? '';
    const isNewTab = !url || url === 'oven://newtab' || url === 'oven://newtab/' || url === 'about:blank';
    this.isBookmarked = Boolean(!isNewTab && bookmarks.some((b) => b.url === url));

    if (this.starBtn) {
      this.starBtn.style.visibility = isNewTab ? 'hidden' : 'visible';
      this.starBtn.classList.toggle('is-bookmarked', this.isBookmarked);
      this.starBtn.innerHTML = this.isBookmarked ? STAR_FILLED : STAR_OUTLINE;
    }

    if (document.activeElement !== this.inputEl) {
      this.syncInputValue(url);
    }

    this.updateLeadingIcon(url, isNewTab);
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

  private updateLeadingIcon(url: string, isNewTab: boolean): void {
    if (!this.iconEl) return;
    this.iconEl.classList.remove('is-secure');
    if (isNewTab) {
      this.iconEl.innerHTML = ICON_SEARCH;
    } else if (url.startsWith('https://')) {
      this.iconEl.classList.add('is-secure');
      this.iconEl.innerHTML = ICON_LOCK;
    } else {
      this.iconEl.innerHTML = ICON_GLOBE;
    }
  }
}

if (!customElements.get('oven-omnibox')) {
  customElements.define('oven-omnibox', OvenOmnibox);
}
