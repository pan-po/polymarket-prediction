import type { Session } from "./types";

export const SESSION_SECONDS = 300;

export const slugFor = (start: number) => `btc-updown-5m-${start}`;

export function currentStart(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / SESSION_SECONDS) * SESSION_SECONDS;
}

export function makeSession(start: number): Session {
  return { start, end: start + SESSION_SECONDS, slug: slugFor(start) };
}
