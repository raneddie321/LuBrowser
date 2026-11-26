
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function initNewTab(): Promise<void> {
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

    const totalEl = document.getElementById('nt-ram-total');
    const uiEl = document.getElementById('nt-chrome-ui');
    const savedEl = document.getElementById('nt-saved-ram');
    const cooledEl = document.getElementById('nt-cooled-tabs');
    const adsEl = document.getElementById('nt-ads-blocked');
    const srcEl = document.getElementById('nt-adblock-source');
    const gridEl = document.getElementById('nt-bookmarks-grid');

    if (totalEl) totalEl.textContent = `${Math.round(overview.ram.totalMB)} MB`;
    if (uiEl) uiEl.textContent = `Chrome UI Shell: ${overview.ram.chromeUiMB} MB`;
    if (savedEl) savedEl.textContent = `${Math.round(overview.ram.estimatedSavedMB)} MB`;
    if (cooledEl) {
      cooledEl.textContent = `${overview.ram.cooledTabCount} cooled · ${overview.settings.idleCoolDownMinutes}m idle timer`;
    }
    if (adsEl) adsEl.textContent = String(overview.adblock.totalBlocked);
    if (srcEl) {
      srcEl.textContent = overview.adblock.enabled
        ? `Shield ON (${overview.adblock.engineSource})`
        : 'Shield Paused';
    }

    if (gridEl) {
      gridEl.innerHTML = overview.bookmarks
        .map(
          (bm) => `
          <button class="quick-tile" data-url="${escapeHtml(bm.url)}">
            <span class="quick-tile-title">${escapeHtml(bm.title)}</span>
            <span class="quick-tile-url">${escapeHtml(bm.url)}</span>
          </button>
        `
        )
        .join('');

      gridEl.querySelectorAll<HTMLButtonElement>('.quick-tile').forEach((tile) => {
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
  }, 3000);
}

void initNewTab();
