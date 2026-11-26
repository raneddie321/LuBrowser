import type { BookmarkEntry } from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class OvenBookmarksBar extends HTMLElement {
  private bookmarks: BookmarkEntry[] = [];
  private visible = false;

  public connectedCallback(): void {
    this.render();
  }

  public update(bookmarks: BookmarkEntry[], visible: boolean): void {
    this.bookmarks = bookmarks;
    this.visible = visible;
    this.render();
  }

  private render(): void {
    if (!this.visible) {
      this.innerHTML = `<div class="bookmarks-row is-hidden"></div>`;
      return;
    }

    const chips = this.bookmarks
      .map((bm) => {
        const iconHtml = bm.favicon
          ? `<img class="bookmark-chip-icon" src="${escapeHtml(bm.favicon)}" alt="" onerror="this.style.display='none';" />`
          : '';
        return `
          <button class="bookmark-chip" data-url="${escapeHtml(bm.url)}" data-id="${escapeHtml(bm.id)}" title="${escapeHtml(
            bm.url
          )}">
            ${iconHtml}
            <span>${escapeHtml(bm.title)}</span>
            <span class="bookmark-chip-remove" data-remove-id="${escapeHtml(bm.id)}" title="Remove bookmark">×</span>
          </button>
        `;
      })
      .join('');

    this.innerHTML = `<div class="bookmarks-row">${chips}</div>`;

    this.querySelectorAll<HTMLButtonElement>('.bookmark-chip').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        const removeEl = (ev.target as HTMLElement).closest<HTMLElement>('[data-remove-id]');
        if (removeEl?.dataset.removeId) {
          ev.stopPropagation();
          this.dispatchEvent(
            new CustomEvent('oven-remove-bookmark', {
              bubbles: true,
              detail: { id: removeEl.dataset.removeId },
            })
          );
          return;
        }
        const url = btn.dataset.url;
        if (url) {
          void window.oven.navigate(url);
        }
      });

      btn.addEventListener('auxclick', (ev) => {
        if (ev.button === 1 && btn.dataset.url) {
          ev.preventDefault();
          void window.oven.createTab(btn.dataset.url, false);
        }
      });
    });
  }
}

if (!customElements.get('oven-bookmarks-bar')) {
  customElements.define('oven-bookmarks-bar', OvenBookmarksBar);
}
