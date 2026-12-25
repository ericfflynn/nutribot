"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// A full-width sheet from the bottom of the screen (Dec 25, 2026: labeling
// and editing workouts, which were cramped inline beside the day column).
// Dragging its grabber down, Done, tapping outside or Escape closes it; swiping up
// opens its editor; the page behind doesn't move.
const CLOSE_PX = 90;
const EXPAND_PX = 60;

export function BottomSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Pin the page in place behind the sheet: iOS ignores overflow: hidden
    // on the body, so the page scrolled along with a drag in the sheet.
    const scrollY = window.scrollY;
    const body = document.body.style;
    const previous = { position: body.position, top: body.top, width: body.width };
    body.position = "fixed";
    body.top = `-${scrollY}px`;
    body.width = "100%";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      Object.assign(body, previous);
      window.scrollTo(0, scrollY);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Touch, with native listeners so a move can be cancelled (React's are
  // passive): drag the grabber or title down to close (past CLOSE_PX; short of it,
  // it springs back), swipe up on a sheet that's not scrolled to open its
  // editor (the element marked data-sheet-expand), and never let a drag
  // run through to the page behind, which iOS bounces otherwise.
  const sheet = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const element = sheet.current;
    const outside = backdrop.current;
    if (!element || !outside) return;
    let start: { y: number; scrollTop: number; onHeader: boolean } | null = null;
    let dy = 0;
    const onStart = (event: TouchEvent) => {
      const onHeader = event.target instanceof Element && event.target.closest(".bottom-sheet-grabber, .bottom-sheet-top") != null;
      start = { y: event.touches[0].clientY, scrollTop: element.scrollTop, onHeader };
      dy = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      dy = event.touches[0].clientY - start.y;
      const scrollable = element.scrollHeight > element.clientHeight + 1;
      const atTop = element.scrollTop <= 0;
      const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
      if (dy > 0 && start.onHeader) {
        event.preventDefault();
        setOffset(dy);
      } else if (!scrollable || (dy > 0 && atTop) || (dy < 0 && atBottom)) {
        event.preventDefault();
      }
    };
    const onEnd = () => {
      if (!start) return;
      const scrolled = start.scrollTop > 0;
      const onHeader = start.onHeader;
      start = null;
      setOffset(0);
      if (onHeader && dy > CLOSE_PX) close.current();
      else if (dy < -EXPAND_PX && !scrolled) element.querySelector<HTMLElement>("[data-sheet-expand]")?.click();
    };
    const block = (event: TouchEvent) => {
      if (event.target === outside) event.preventDefault();
    };
    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: false });
    element.addEventListener("touchend", onEnd);
    element.addEventListener("touchcancel", onEnd);
    outside.addEventListener("touchmove", block, { passive: false });
    return () => {
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", onEnd);
      element.removeEventListener("touchcancel", onEnd);
      outside.removeEventListener("touchmove", block);
    };
  }, []);

  return createPortal(
    <div ref={backdrop} className="bottom-sheet-backdrop" onClick={onClose}>
      <div
        ref={sheet}
        className="bottom-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        style={offset ? { transform: `translateY(${offset}px)`, transition: "none" } : undefined}
      >
        <span className="bottom-sheet-grabber" aria-hidden="true">
          <i />
        </span>
        <div className="bottom-sheet-top">
          <h2 className="bottom-sheet-title">{title}</h2>
          <button type="button" className="text-button strong" onClick={() => close.current()}>
            Done
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

// A row that opens its content in a sheet: Training's workouts (Dec 25,
// 2026), so the zones, labeling and editing get the screen's full width
// instead of a narrow column beside the day.
export function SheetRow({ title, summary, children }: { title: string; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="sheet-row" onClick={() => setOpen(true)}>
        {summary}
      </button>
      {open ? (
        <BottomSheet title={title} onClose={() => setOpen(false)}>
          {children}
        </BottomSheet>
      ) : null}
    </>
  );
}
