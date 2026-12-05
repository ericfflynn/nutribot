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
        const result = response.ok ? ((await response.json()) as { ready: boolean }) : { ready: false };
        if (result.ready) router.refresh();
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
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(HEALTH_SYNCED_EVENT, check);
    };
  }, [router]);

  return null;
}
