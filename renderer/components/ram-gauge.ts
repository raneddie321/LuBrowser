import type { RamTelemetrySnapshot } from '../../main/types';

export class OvenRamGauge extends HTMLElement {
  private labelEl!: HTMLSpanElement;
  private fillEl!: HTMLDivElement;
  private coolBtn!: HTMLButtonElement;

  public connectedCallback(): void {
    this.innerHTML = `
      <div class="ram-pill-group">
        <button id="ram-inspector-toggle-btn" class="ram-readout-btn" title="Open Live RAM & Oven Cooling System Inspector">
          <div class="ram-thermal-bar">
            <div class="ram-thermal-fill" id="ram-thermal-fill" style="width: 18%"></div>
          </div>
          <span class="tabular" id="ram-total-label">-- MB</span>
        </button>
        <button id="cool-all-quick-btn" class="cool-all-quick-btn" title="Cool Down All Background Tabs immediately">
          <span>❄</span>
          <span>Cool Down</span>
        </button>
      </div>
    `;

    this.labelEl = this.querySelector('#ram-total-label') as HTMLSpanElement;
    this.fillEl = this.querySelector('#ram-thermal-fill') as HTMLDivElement;
    this.coolBtn = this.querySelector('#cool-all-quick-btn') as HTMLButtonElement;

    this.querySelector('#ram-inspector-toggle-btn')?.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('oven-open-drawer', { bubbles: true, detail: { panel: 'ram' } }));
    });

    this.coolBtn.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('oven-cool-all', { bubbles: true }));
    });
  }

  public update(telemetry: RamTelemetrySnapshot): void {
    if (!this.labelEl || !this.fillEl) return;
    const mb = Math.round(telemetry.totalMB);
    this.labelEl.textContent = `${mb} MB`;

    // Scale gauge cleanly relative to an 800 MB lightweight desktop reference budget
    const pct = Math.max(8, Math.min(100, Math.round((telemetry.totalMB / 800) * 100)));
    this.fillEl.style.width = `${pct}%`;
  }
}

if (!customElements.get('oven-ram-gauge')) {
  customElements.define('oven-ram-gauge', OvenRamGauge);
}
