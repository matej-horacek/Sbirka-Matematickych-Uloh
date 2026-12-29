import { Injectable } from '@nestjs/common';

const WINDOW_MS = 10 * 60_000;
const MAX_UNKNOWN = 30;

/**
 * Counts unknown student link codes per client address (in memory, per API instance), so nobody can
 * walk through codes. A 50-bit code can't be guessed anyway; this keeps the anonymous endpoint cheap.
 * Known codes are never counted: a whole class behind one school address opens the same link.
 */
@Injectable()
export class UnknownCodeLimiter {
  private readonly hits = new Map<string, number[]>();

  /** Seconds to wait when `address` is over the limit, otherwise 0. */
  retryAfter(address: string, now = Date.now()): number {
    const recent = this.recent(address, now);
    if (recent.length < MAX_UNKNOWN) return 0;
    return Math.ceil((recent[0] + WINDOW_MS - now) / 1000);
  }

  recordUnknown(address: string, now = Date.now()): void {
    const recent = this.recent(address, now);
    recent.push(now);
    this.hits.set(address, recent);
  }

  /** The hits inside the window, oldest first. Old ones are dropped as a side effect. */
  private recent(address: string, now: number): number[] {
    const recent = (this.hits.get(address) ?? []).filter((t) => t > now - WINDOW_MS);
    if (recent.length === 0) this.hits.delete(address);
    else this.hits.set(address, recent);
    return recent;
  }
}
