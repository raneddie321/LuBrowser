import type { HistoryEntry } from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderHistory(items: HistoryEntry[]): void {
  const listEl = document.getElementById('history-list');
  if (!listEl) return;

  if (items.length === 0) {
    listEl.innerHTML = `
      <div class="ext-card" style="text-align:center; color: var(--text-muted); padding: 28px 16px;">
        No browsing history entries match your query.
      </div>
    `;
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const timeLabel = new Date(item.visitedAt).toLocaleString();
      return `
        <div class="ext-card" style="padding: 11px 15px; display:flex; align-items:center; justify-content:space-between; gap:12px;">
          <div style="min-width:0; flex:1; cursor:pointer;" data-open-url="${escapeHtml(item.url)}">
            <div style="font-weight:600; font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              ${escapeHtml(item.title)}
            </div>
            <div class="tabular" style="font-size:11px; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              ${escapeHtml(item.url)} · ${escapeHtml(timeLabel)}
            </div>
          </div>
          <button class="btn" data-delete-id="${escapeHtml(item.id)}">Delete</button>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLElement>('[data-open-url]').forEach((el) => {
    el.addEventListener('click', () => {
      const url = el.dataset.openUrl;
      if (url && window.ovenInternal) {
        void window.ovenInternal.navigateCurrentTab(url);
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteId;
      if (!id || !window.ovenInternal) return;
      const updated = await window.ovenInternal.deleteHistoryItem(id);
      renderHistory(updated);
    });
  });
}

async function initHistoryPage(): Promise<void> {
  if (!window.ovenInternal) return;
  const searchInput = document.getElementById('history-search-input') as HTMLInputElement | null;

  const load = async (q?: string): Promise<void> => {
    if (!window.ovenInternal) return;
    const entries = await window.ovenInternal.getHistory(q);
    renderHistory(entries);
  };

  searchInput?.addEventListener('input', () => {
    void load(searchInput.value);
  });

  document.getElementById('clear-history-btn')?.addEventListener('click', async () => {
    if (!window.ovenInternal) return;
    await window.ovenInternal.clearHistory();
    renderHistory([]);
  });

  await load();
}

void initHistoryPage();
