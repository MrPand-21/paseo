/** How long an unused remote chat stays reachable from a phone. */
export const REMOTE_IDLE_LIMIT_MS = 12 * 60 * 60_000;

export interface RemoteWakeHold {
  working: boolean;
  lastActiveAt: number;
}

export class RemoteWakeHolds {
  private readonly holds = new Map<string, RemoteWakeHold>();
  private readonly listeners = new Set<() => void>();

  set(key: string, hold: RemoteWakeHold): void {
    this.holds.set(key, hold);
    this.notify();
  }

  delete(key: string): void {
    if (this.holds.delete(key)) this.notify();
  }

  has(key: string): boolean {
    return this.holds.has(key);
  }

  values(): RemoteWakeHold[] {
    return [...this.holds.values()];
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export const remoteWakeHolds = new RemoteWakeHolds();
