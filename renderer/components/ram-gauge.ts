import type { RamTelemetrySnapshot } from '../../main/types';

const SNOWFLAKE_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 2v12M2.8 5l10.4 6M13.2 5L2.8 11"/></svg>`;

export class OvenRamGauge extends HTMLElement {
  private labelEl!: HTMLSpanElement;
  private dotEl!: HTMLSpanElement;
  private coolBtn!: HTMLButtonElement;

  public connectedCallback(): void {
    this.innerHTML = `
      <div class="ram-pill-group">
        <button id="ram-inspector-toggle-btn" class="ram-readout-btn" title="Memory &amp; Cooling Inspector">
          <span class="ram-status-dot" id="ram-status-dot"></span>
          <span class="tabular" id="ram-total-label">-- MB</span>
        </button>
        <button id="cool-all-quick-btn" class="cool-all-quick-btn" title="Cool Down All Background Tabs" aria-label="Cool Down All Background Tabs">
          ${SNOWFLAKE_SVG}
        </button>
      </div>
    `;

    this.labelEl = this.querySelector('#ram-total-label') as HTMLSpanElement;
    this.dotEl = this.querySelector('#ram-status-dot') as HTMLSpanElement;
    this.coolBtn = this.querySelector('#cool-all-quick-btn') as HTMLButtonElement;

    this.querySelector('#ram-inspector-toggle-btn')?.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('oven-open-drawer', { bubbles: true, detail: { panel: 'ram' } }));
    });

    this.coolBtn.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('oven-cool-all', { bubbles: true }));
    });
  }

  public update(telemetry: RamTelemetrySnapshot): void {
    if (!this.labelEl || !this.dotEl) return;
    const mb = Math.round(telemetry.totalMB);
    this.labelEl.textContent = `${mb} MB`;
    this.dotEl.classList.toggle('is-warm', mb > 650);
  }
}

if (!customElements.get('oven-ram-gauge')) {
  customElements.define('oven-ram-gauge', OvenRamGauge);
}
