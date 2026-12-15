import { Injectable } from '@nestjs/common';

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

/** Защита от перебора: 5 неудачных попыток входа за 15 минут на пару email + IP. */
@Injectable()
export class LoginThrottle {
  private readonly failures = new Map<string, number[]>();

  private recent(key: string): number[] {
    const now = Date.now();
    const list = (this.failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    this.failures.set(key, list);
    return list;
  }

  isBlocked(key: string): boolean {
    return this.recent(key).length >= MAX_FAILURES;
  }

  fail(key: string) {
    this.recent(key).push(Date.now());
  }

  reset(key: string) {
    this.failures.delete(key);
  }
}
