import type { ExtensionInfo } from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const expandedPermIds = new Set<string>();

function showStatus(message: string, ok: boolean): void {
  const el = document.getElementById('ext-status-msg');
  if (!el) return;
  el.textContent = message;
  el.className = `status-msg is-visible ${ok ? 'ok' : 'err'}`;
}

function renderExtensions(items: ExtensionInfo[]): void {
  const listEl = document.getElementById('extensions-list');
  if (!listEl) return;

  if (items.length === 0) {
    listEl.innerHTML = `
      <div class="ext-card" style="text-align:center; color: var(--text-muted); padding: 34px 16px;">
        No extensions installed yet. Click <strong>Load Unpacked…</strong> or install a <code>.crx</code> archive above.
      </div>
    `;
    return;
  }

  listEl.innerHTML = items
    .map((ext) => {
      const iconHtml = ext.iconDataUrl
        ? `<img class="ext-icon" src="${escapeHtml(ext.iconDataUrl)}" alt="" />`
        : `<span class="ext-icon">${escapeHtml((ext.name[0] ?? 'E').toUpperCase())}</span>`;

      const isExpanded = expandedPermIds.has(ext.id);
      const allPerms = [...ext.permissions, ...ext.hostPermissions];
      const permsHtml =
        allPerms.length > 0
          ? allPerms.map((p) => `<span class="tag tabular">${escapeHtml(p)}</span>`).join('')
          : `<span style="color:var(--text-muted);">No elevated API or host permissions requested.</span>`;

      return `
        <article class="ext-card ${ext.enabled ? '' : 'is-disabled'}" data-ext-id="${escapeHtml(ext.id)}">
          <div class="ext-header">
            <div class="ext-identity">
              ${iconHtml}
              <div>
                <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                  <strong style="font-size:14px; font-weight:600;">${escapeHtml(ext.name)}</strong>
                  <span class="tag tabular">v${escapeHtml(ext.version)}</span>
                  <span class="tag">MV${ext.manifestVersion}</span>
                  <span class="tag">${escapeHtml(ext.source)}</span>
                </div>
                <p style="margin:5px 0 6px; color:var(--text-secondary); font-size:12.5px;">
                  ${escapeHtml(ext.description || 'Chrome Extension loaded in Oven Browser.')}
                </p>
                <div class="tabular" style="font-size:11px; color:var(--text-muted);">
                  ${escapeHtml(ext.id)}
                </div>
              </div>
            </div>

            <div style="display:flex; align-items:center; gap:10px; flex-shrink:0;">
              <button class="btn" data-action="inspect" data-id="${escapeHtml(ext.id)}">
                ${isExpanded ? 'Hide Permissions' : `Permissions (${allPerms.length})`}
              </button>
              <button class="btn btn-danger" data-action="remove" data-id="${escapeHtml(ext.id)}">
                Remove
              </button>
              <button
                class="switch-btn ${ext.enabled ? 'is-on' : ''}"
                data-action="toggle"
                data-id="${escapeHtml(ext.id)}"
                data-enabled="${ext.enabled ? '1' : '0'}"
                role="switch"
                aria-checked="${ext.enabled ? 'true' : 'false'}"
                title="${ext.enabled ? 'Disable extension' : 'Enable extension'}"
              >
                <span class="switch-knob"></span>
              </button>
            </div>
          </div>

          ${
            isExpanded
              ? `<div class="perm-drawer">
                  <div style="font-weight:500; color:var(--text-primary);">Declared API &amp; Host Permissions</div>
                  <div class="perm-chips">${permsHtml}</div>
                  <div class="tabular" style="margin-top:10px; font-size:11px; color:var(--text-muted);">
                    ${escapeHtml(ext.path)}
                  </div>
                </div>`
              : ''
          }
        </article>
      `;
    })
    .join('');

  listEl.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (!id || !window.ovenInternal) return;

      if (action === 'inspect') {
        if (expandedPermIds.has(id)) expandedPermIds.delete(id);
        else expandedPermIds.add(id);
        renderExtensions(items);
      } else if (action === 'toggle') {
        const currentlyEnabled = btn.dataset.enabled === '1';
        const res = await window.ovenInternal.toggleExtension(id, !currentlyEnabled);
        if (!res.ok && res.error) {
          showStatus(res.error, false);
        } else {
          showStatus(`Extension ${!currentlyEnabled ? 'enabled' : 'disabled'}.`, true);
        }
        renderExtensions(res.extensions);
      } else if (action === 'remove') {
        const res = await window.ovenInternal.removeExtension(id);
        showStatus('Extension removed.', true);
        renderExtensions(res.extensions);
      }
    });
  });
}

async function initExtensionsPage(): Promise<void> {
  if (!window.ovenInternal) return;

  const refresh = async (): Promise<void> => {
    if (!window.ovenInternal) return;
    const list = await window.ovenInternal.getExtensions();
    renderExtensions(list);
  };

  document.getElementById('btn-load-unpacked')?.addEventListener('click', async () => {
    if (!window.ovenInternal) return;
    const res = await window.ovenInternal.loadUnpackedExtension();
    if (res.ok && res.extension) {
      showStatus(`Loaded "${res.extension.name}" (v${res.extension.version}).`, true);
      await refresh();
    } else if (res.error && res.error !== 'Selection cancelled.') {
      showStatus(res.error, false);
    }
  });

  document.getElementById('btn-install-crx')?.addEventListener('click', async () => {
    if (!window.ovenInternal) return;
    const res = await window.ovenInternal.installCrxExtension();
    if (res.ok && res.extension) {
      showStatus(`Installed "${res.extension.name}" (v${res.extension.version}).`, true);
      await refresh();
    } else if (res.error && res.error !== 'Selection cancelled.') {
      showStatus(res.error, false);
    }
  });

  const form = document.getElementById('webstore-install-form') as HTMLFormElement | null;
  const idInput = document.getElementById('webstore-id-input') as HTMLInputElement | null;

  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const raw = idInput?.value.trim() ?? '';
    if (!raw || !window.ovenInternal) return;

    let res;
    if (raw.endsWith('.crx') || raw.endsWith('.zip')) {
      res = await window.ovenInternal.installCrxExtension(raw);
    } else if (raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('~') || /^[a-zA-Z]:\\/.test(raw)) {
      res = await window.ovenInternal.loadUnpackedExtension(raw);
    } else {
      showStatus('Downloading & installing from Chrome Web Store…', true);
      res = await window.ovenInternal.installWebStoreExtension(raw);
    }

    if (res.ok && res.extension) {
      if (idInput) idInput.value = '';
      showStatus(`Installed "${res.extension.name}" (v${res.extension.version}).`, true);
      await refresh();
    } else {
      showStatus(res.error ?? 'Installation failed.', false);
    }
  });

  await refresh();
}

void initExtensionsPage();
