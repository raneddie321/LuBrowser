function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function monogramForUrl(title: string, url: string): string {
  const cleanTitle = title.trim();
  if (cleanTitle) return cleanTitle[0].toUpperCase();
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return (host[0] ?? 'W').toUpperCase();
  } catch {
    return 'W';
  }
}

const ENGINE_NAMES: Record<string, string> = {
  duckduckgo: 'DuckDuckGo',
  google: 'Google',
  brave: 'Brave Search',
  startpage: 'Startpage',
};

function updateClock(): void {
  const timeEl = document.getElementById('nt-clock-time');
  const dateEl = document.getElementById('nt-clock-date');
  const now = new Date();

  if (timeEl) {
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    timeEl.textContent = `${hours}:${minutes}`;
  }

  if (dateEl) {
    dateEl.textContent = now.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  }
}

async function initNewTab(): Promise<void> {
  updateClock();
  window.setInterval(updateClock, 15_000);

  const form = document.getElementById('newtab-search-form') as HTMLFormElement | null;
  const input = document.getElementById('newtab-search-input') as HTMLInputElement | null;

  form?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const val = input?.value.trim();
    if (val && window.ovenInternal) {
      void window.ovenInternal.navigateCurrentTab(val);
    }
  });

  if (!window.ovenInternal) return;

  const refresh = async (): Promise<void> => {
    if (!window.ovenInternal) return;
    const overview = await window.ovenInternal.getOverview();

    if (input) {
      const engineName = ENGINE_NAMES[overview.settings.searchEngine] ?? 'the web';
      input.placeholder = `Search ${engineName} or enter address`;
    }

    const totalEl = document.getElementById('nt-ram-total');
    const adsEl = document.getElementById('nt-ads-blocked');
    const cooledEl = document.getElementById('nt-cooled-tabs');
    const gridEl = document.getElementById('nt-bookmarks-grid');

    if (totalEl) totalEl.textContent = `${Math.round(overview.ram.totalMB)} MB RAM`;
    if (adsEl) {
      const n = overview.adblock.totalBlocked;
      adsEl.textContent = `${n} tracker${n === 1 ? '' : 's'} blocked`;
    }
    if (cooledEl) {
      const c = overview.ram.cooledTabCount;
      cooledEl.textContent = `${c} tab${c === 1 ? '' : 's'} sleeping`;
    }

    if (gridEl) {
      const shortcuts = overview.bookmarks.slice(0, 7);
      gridEl.innerHTML = shortcuts
        .map((bm) => {
          const letter = escapeHtml(monogramForUrl(bm.title, bm.url));
          const iconInner = bm.favicon
            ? `<img class="shortcut-favicon" src="${escapeHtml(bm.favicon)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline';" /><span style="display:none;">${letter}</span>`
            : `<span>${letter}</span>`;
          return `
            <button class="shortcut-item" data-url="${escapeHtml(bm.url)}" title="${escapeHtml(bm.url)}">
              <span class="shortcut-squircle">${iconInner}</span>
              <span class="shortcut-label">${escapeHtml(bm.title)}</span>
            </button>
          `;
        })
        .join('');

      gridEl.querySelectorAll<HTMLButtonElement>('.shortcut-item').forEach((tile) => {
        tile.addEventListener('click', () => {
          const url = tile.dataset.url;
          if (url && window.ovenInternal) {
            void window.ovenInternal.navigateCurrentTab(url);
          }
        });
      });
    }
  };

  await refresh();
  window.setInterval(() => {
    void refresh();
  }, 4000);
}

void initNewTab();
