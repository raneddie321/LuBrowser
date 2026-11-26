import type { OvenStorage } from './storage';
import type { OvenWindowManager } from './window-manager';

/**
 * "The Oven Cooling System" — Automatic Background Tab Sleeping Scheduler.
 *
 * Periodically inspects background tabs across all open browser windows and discards
 * idle `WebContentsView` instances that exceed `settings.idleCoolDownMinutes` (default 5 min),
 * while respecting pinned, audio-playing, and dirty-form safety guards.
 */
export class OvenCoolingScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;

  constructor(
    private readonly storage: OvenStorage,
    private readonly windowManager: OvenWindowManager,
    private readonly onTabsCooled: () => void
  ) {}

  public start(pollIntervalMs = 3000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, pollIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<number> {
    if (this.isTickRunning) return 0;
    this.isTickRunning = true;

    try {
      const { idleCoolDownMinutes } = this.storage.getSettings();
      const idleThresholdMs = Math.max(1000, Math.round(idleCoolDownMinutes * 60_000));
      let totalCooled = 0;

      for (const controller of this.windowManager.getAllControllers()) {
        totalCooled += await controller.coolDownIdleTabs(idleThresholdMs);
      }

      if (totalCooled > 0) {
        this.onTabsCooled();
      }
      return totalCooled;
    } finally {
      this.isTickRunning = false;
    }
  }
}
