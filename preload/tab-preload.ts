import { contextBridge, ipcRenderer } from 'electron';
import { createOvenInternalBridge } from './internal-preload';

// 1. Expose internal management bridge ONLY to privileged `oven://` pages
if (window.location.protocol === 'oven:') {
  contextBridge.exposeInMainWorld('ovenInternal', createOvenInternalBridge(ipcRenderer));
}

// 2. Lightweight passive form-dirty guard for Smart Tab Discarding ("Cool Down" protection)
//    Runs strictly in the isolated preload world with zero main-world globals leaked to websites.
let reportedDirty = false;

function checkDirtyControls(): boolean {
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLElement>(
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea, [contenteditable="true"]'
  );

  for (const el of Array.from(fields)) {
    if (el.isContentEditable && (el.textContent ?? '').trim().length > 0) {
      return true;
    }
    if ('value' in el && 'defaultValue' in el) {
      const inputEl = el as HTMLInputElement | HTMLTextAreaElement;
      if (inputEl.value !== inputEl.defaultValue && inputEl.value.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

function updateDirtyState(forceDirty?: boolean): void {
  const nextDirty = forceDirty ?? checkDirtyControls();
  if (nextDirty !== reportedDirty) {
    reportedDirty = nextDirty;
    ipcRenderer.send('tab:dirty-state', reportedDirty);
  }
}

window.addEventListener(
  'input',
  (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    ) {
      updateDirtyState();
    }
  },
  { capture: true, passive: true }
);

window.addEventListener(
  'submit',
  () => {
    reportedDirty = false;
    ipcRenderer.send('tab:dirty-state', false);
  },
  { capture: true, passive: true }
);
