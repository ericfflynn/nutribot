"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Pull this far (px, after damping) and let go to refresh.
const PULL_TRIGGER = 60;
const PULL_MAX = 90;

async function post(url: string, body: object) {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null;
  } catch {
    return null; // offline: the next open tries again
  }
}

// When the app opens or comes back to the foreground, the Fitbit owner's
// light sync runs (the server skips it within 15 minutes of the last), then
// today's morning call is made if it's due (lib/body-state/call.ts). Pulling
// down from the top does both again, and makes the call even without last
// night's sleep (on a computer, the title bar's Refresh). The title bar shows what's running. Other users' pull only
// reloads the page.
let busy = false;

export function HealthSync({ owner }: { owner: boolean }) {
  const router = useRouter();
  const [label, setLabel] = useState<string | null>(null);
  const [pull, setPull] = useState(0);

  const run = useCallback(
    async (pulled: boolean) => {
      if (!owner) {
        if (pulled) router.refresh();
        return;
      }
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      setLabel("Syncing");
      try {
        const sync = await post("/api/health/auto-sync", { pulled });
        if (sync?.synced) router.refresh();
        // The call answers at once unless it's being made, which takes a minute or two.
        const making = setTimeout(() => setLabel("Making today's call"), 1500);
        const call = await post("/api/daily-call", { withoutSleep: pulled });
        clearTimeout(making);
        if (call?.made || pulled) router.refresh();
      } finally {
        busy = false;
        setLabel(null);
      }
    },
    [owner, router]
  );

  useEffect(() => {
    const opened = () => run(false);
    opened();
    document.addEventListener("visibilitychange", opened);
    return () => document.removeEventListener("visibilitychange", opened);
  }, [run]);

  // Pull to refresh from the top of the page (not inside the chat or a sheet).
  const pullRef = useRef(0);
  useEffect(() => {
    let startY: number | null = null;
    const show = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };
    const start = (event: TouchEvent) => {
      const inSheet = event.target instanceof Element && event.target.closest(".chat-backdrop, .bottom-sheet-backdrop");
      startY = window.scrollY <= 0 && !inSheet ? event.touches[0].clientY : null;
    };
    const move = (event: TouchEvent) => {
      if (startY == null) return;
      const dy = event.touches[0].clientY - startY;
      show(dy > 0 ? Math.min(dy * 0.5, PULL_MAX) : 0);
    };
    const end = () => {
      if (startY == null) return;
      startY = null;
      if (pullRef.current >= PULL_TRIGGER) run(true);
      show(0);
    };
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  }, [run]);

  return (
    <>
      {pull > 0 ? (
        <div className="pull-refresh" style={{ opacity: Math.min(pull / PULL_TRIGGER, 1), transform: `translate(-50%, ${pull - 36}px) rotate(${pull * 4}deg)` }} aria-hidden="true">
          <span className={pull >= PULL_TRIGGER ? "spinner dark ready" : "spinner dark still"} />
        </div>
      ) : null}
      {label ? (
        <span className="auto-sync" role="status">
          <span className="spinner dark" aria-hidden="true" /> {label}
        </span>
      ) : (
        // No pull on a computer: a Refresh button there instead (hidden on touch screens).
        <button className="text-button desktop-refresh" type="button" onClick={() => run(true)}>
          Refresh
        </button>
      )}
    </>
  );
}
