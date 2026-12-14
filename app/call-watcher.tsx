"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export const HEALTH_SYNCED_EVENT = "nutribot:health-synced";

// Shown on Today while the morning card waits for Claude's call. Asks the
// server to make it (or wait for it) when the page opens, after each
// auto-sync (it may bring in last night's sleep) and when the app comes back
// to the foreground, then refreshes the page so the card appears. Once it's
// there, the page stops rendering this.
let inFlight = false;
let again = false;
// While another request (the morning sync) is still making the call, ask
// again after a pause rather than waiting for the next tab switch (Dec 13,
// 2026: a call can outlast the route's wait).
const RETRY_MS = 15_000;
const MAX_RETRIES = 12;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export function CallWatcher() {
  const router = useRouter();

  useEffect(() => {
    async function check() {
      if (document.visibilityState !== "visible") return;
      if (inFlight) {
        again = true; // a sync may have brought in sleep: ask once more after
        return;
      }
      inFlight = true;
      again = false;
      try {
        const response = await fetch("/api/daily-call", { method: "POST" });
        const result = response.ok ? ((await response.json()) as { ready: boolean; making?: boolean }) : { ready: false };
        if (result.ready) {
          retries = 0;
          router.refresh();
        } else if (result.making && retries < MAX_RETRIES && !retryTimer) {
          retries += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            check();
          }, RETRY_MS);
        }
      } catch {
        // Offline: the next open tries again.
      } finally {
        inFlight = false;
      }
      if (again) check();
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener(HEALTH_SYNCED_EVENT, check);
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(HEALTH_SYNCED_EVENT, check);
    };
  }, [router]);

  return null;
}
