import { app, shell, type DownloadItem, type Session } from 'electron';
import crypto from 'node:crypto';
import path from 'node:path';
import type { DownloadItemSnapshot } from './types';

interface ManagedDownload {
  snapshot: DownloadItemSnapshot;
  liveItem: DownloadItem | null;
}

export class OvenDownloadManager {
  private readonly downloads = new Map<string, ManagedDownload>();
  private readonly attachedSessions = new WeakSet<Session>();
  private readonly listeners = new Set<(items: DownloadItemSnapshot[]) => void>();

  public attachToSession(targetSession: Session): void {
    if (this.attachedSessions.has(targetSession)) {
      return;
    }
    this.attachedSessions.add(targetSession);

    targetSession.on('will-download', (_event, item) => {
      const id = `dl-${crypto.randomUUID().slice(0, 8)}`;
      const downloadsDir = app.getPath('downloads');
      const savePath = path.join(downloadsDir, item.getFilename());
      item.setSavePath(savePath);

      const managed: ManagedDownload = {
        liveItem: item,
        snapshot: {
          id,
          filename: item.getFilename(),
          url: item.getURL(),
          savePath,
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
          state: 'progressing',
          paused: item.isPaused(),
          startedAt: Date.now(),
          completedAt: null,
        },
      };

      this.downloads.set(id, managed);
      this.emit();

      item.on('updated', (_ev, state) => {
        managed.snapshot.receivedBytes = item.getReceivedBytes();
        managed.snapshot.totalBytes = item.getTotalBytes();
        managed.snapshot.savePath = item.getSavePath() || savePath;
        managed.snapshot.paused = item.isPaused();
        managed.snapshot.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        this.emit();
      });

      item.once('done', (_ev, state) => {
        managed.snapshot.receivedBytes = item.getReceivedBytes();
        managed.snapshot.totalBytes = Math.max(item.getTotalBytes(), item.getReceivedBytes());
        managed.snapshot.savePath = item.getSavePath() || savePath;
        managed.snapshot.paused = false;
        managed.snapshot.state = state;
        managed.snapshot.completedAt = Date.now();
        managed.liveItem = null;
        this.emit();
      });
    });
  }

  public getSnapshots(): DownloadItemSnapshot[] {
    return Array.from(this.downloads.values())
      .map((d) => ({ ...d.snapshot }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  public control(
    id: string,
    action: 'pause' | 'resume' | 'cancel' | 'show' | 'clear-completed'
  ): DownloadItemSnapshot[] {
    if (action === 'clear-completed') {
      for (const [key, entry] of this.downloads.entries()) {
        if (entry.snapshot.state !== 'progressing') {
          this.downloads.delete(key);
        }
      }
      this.emit();
      return this.getSnapshots();
    }

    const entry = this.downloads.get(id);
    if (!entry) return this.getSnapshots();

    if (action === 'show' && entry.snapshot.savePath) {
      shell.showItemInFolder(entry.snapshot.savePath);
      return this.getSnapshots();
    }

    if (entry.liveItem) {
      if (action === 'pause' && !entry.liveItem.isPaused()) {
        entry.liveItem.pause();
        entry.snapshot.paused = true;
      } else if (action === 'resume' && entry.liveItem.canResume()) {
        entry.liveItem.resume();
        entry.snapshot.paused = false;
      } else if (action === 'cancel') {
        entry.liveItem.cancel();
      }
      this.emit();
    }

    return this.getSnapshots();
  }

  public onUpdated(cb: (items: DownloadItemSnapshot[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    const snapshots = this.getSnapshots();
    for (const cb of this.listeners) {
      cb(snapshots);
    }
  }
}
