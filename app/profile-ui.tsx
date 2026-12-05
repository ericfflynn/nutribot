"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { restoreProfileAction, saveProfileAction } from "./actions";
import { openChat } from "./chat-sheet";
import { PROFILE_SECTIONS, SECTION_INFO, type ProfileEntry, type ProfileSection } from "@/lib/profile-core";
import type { ProfileVersion } from "@/lib/profile";

// The Profile page (docs/chat-redesign-plan.md, Phase 1), option B of the
// mockup (https://claude.ai/artifact/KLLh6H7eWLApwEAXQ3bunk): interview
// progress, a note when a check-in is due, one row per section; a section
// opens in a sheet to read whole, edit, or see and restore its history.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(date: string) {
  const [, month, day] = date.slice(0, 10).split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

const SOURCE_LABELS: Record<string, string> = { interview: "interview", chat: "from chat", page: "by you", dream: "overnight" };

function rhythm(section: ProfileSection) {
  const every = SECTION_INFO[section].checkEveryDays;
  return every === null ? "grows as we learn" : every <= 7 ? "checked weekly" : every <= 31 ? "checked monthly" : "checked every few months";
}


export function ProfileView({
  entries,
  due,
  versions
}: {
  entries: ProfileEntry[];
  due: ProfileSection[];
  versions: ProfileVersion[];
}) {
  const [open, setOpen] = useState<ProfileSection | null>(null);
  const bySection = new Map(entries.map((entry) => [entry.section, entry]));
  const filled = PROFILE_SECTIONS.filter((section) => bySection.has(section));
  const next = PROFILE_SECTIONS.find((section) => !bySection.has(section));

  return (
    <div className="profile-page">
      {next ? (
        <section className="profile-progress" aria-label="Interview">
          <div className="profile-progress-head">
            <strong>{filled.length ? `${filled.length} of ${PROFILE_SECTIONS.length} sections done` : "Let's get to know you"}</strong>
            <span>Next: {SECTION_INFO[next].title}</span>
          </div>
          <div className="profile-progress-bars" aria-hidden="true">
            {PROFILE_SECTIONS.map((section) => (
              <span key={section} className={bySection.has(section) ? "on" : undefined} />
            ))}
          </div>
          <span className="profile-progress-note">Tap a section to write it yourself, or let the chat ask you questions.</span>
          <button type="button" className="profile-button" onClick={() => openChat(filled.length ? "Let's keep going on my profile" : "Let's do my profile", { send: true })}>
            Interview me
          </button>
        </section>
      ) : null}

      {due.length ? (
        <p className="profile-due">
          <strong>{due.map((section) => SECTION_INFO[section].title).join(" and ")}</strong> {due.length > 1 ? "are" : "is"} due for a check-in.
          I&apos;ll ask in the chat.
        </p>
      ) : null}

      <section className="profile-sections" aria-label="Sections">
        {PROFILE_SECTIONS.map((section) => {
          const entry = bySection.get(section);
          const title = SECTION_INFO[section].title;
          const row = (
            <>
              <span className="profile-row-text">
                <span className="profile-row-title">
                  <strong>{title}</strong>
                  {due.includes(section) ? <span className="profile-tag">Check-in due</span> : null}
                </span>
                <span className="profile-row-preview">{entry ? entry.body.split("\n")[0] : "Not started"}</span>
              </span>
              <svg className="memories-chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </>
          );
          return (
            <button key={section} type="button" className="profile-row" onClick={() => setOpen(section)}>
              {row}
            </button>
          );
        })}
      </section>

      {open ? (
        <SectionSheet
          key={open}
          section={open}
          entry={bySection.get(open) ?? null}
          due={due.includes(open)}
          versions={versions.filter((version) => version.section === open)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

// A section to read, edit or see the history of; an empty one opens straight
// into writing it, with the interview as the other way in.
function SectionSheet({
  section,
  entry,
  due,
  versions,
  onClose
}: {
  section: ProfileSection;
  entry: ProfileEntry | null;
  due: boolean;
  versions: ProfileVersion[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"read" | "edit" | "history">(entry ? "read" : "edit");
  const [text, setText] = useState(entry?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = SECTION_INFO[section];
  const interview = () => {
    onClose();
    openChat(`Let's do the ${info.title} part of my profile`, { send: true });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.refresh();
    onClose();
  }

  return (
    <div className="memory-sheet-backdrop" onClick={onClose}>
      <section className="memory-sheet" role="dialog" aria-modal="true" aria-label={info.title} onClick={(event) => event.stopPropagation()}>
        <span className="memory-sheet-grabber" aria-hidden="true" />
        {mode === "edit" ? (
          <div className="memory-editor">
            <div className="memory-sheet-top">
              <button type="button" className="text-button" onClick={() => (entry ? setMode("read") : onClose())} disabled={busy}>
                Cancel
              </button>
              <span>{info.title}</span>
              <button
                type="button"
                className="text-button strong"
                disabled={busy || !text.trim() || text.trim() === entry?.body}
                onClick={() => run(() => saveProfileAction({ section, body: text }))}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
            <p className="memory-sheet-meta">{info.hint} Write it to yourself (&ldquo;You want&hellip;&rdquo;) or however feels natural.</p>
            <ProfileTextarea value={text} label={info.title} onChange={setText} />
            <p className="memory-sheet-meta">At most {info.maxWords} words.</p>
            {error ? <p className="workout-editor-error">{error}</p> : null}
            {entry ? null : (
              <button type="button" className="profile-interview-link" onClick={interview} disabled={busy}>
                Or let the chat ask you questions
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="memory-sheet-top">
              <span>{info.title}</span>
              <button type="button" className="text-button" onClick={onClose}>
                Done
              </button>
            </div>
            {mode === "read" && entry ? (
              <>
                <p className="memory-sheet-text profile-sheet-text">{entry.body}</p>
                <p className="memory-sheet-meta">
                  {due ? "Check-in due · " : ""}Last checked {shortDate(entry.checkedAt)} · {rhythm(section)}
                </p>
              </>
            ) : (
              <ol className="profile-history">
                {versions.map((version, index) => (
                  <li key={version.id}>
                    <div>
                      <strong>{version.reason}</strong>
                      <span>
                        {shortDate(version.createdAt)} · {SOURCE_LABELS[version.source] ?? version.source}
                        {index === 0 ? " · current" : ""}
                      </span>
                      <p>{version.body}</p>
                    </div>
                    {index > 0 ? (
                      <button type="button" className="text-button" disabled={busy} onClick={() => run(() => restoreProfileAction(version.id))}>
                        Put back
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            {error ? <p className="workout-editor-error">{error}</p> : null}
            <div className="memory-sheet-actions">
              <button type="button" className="edit" disabled={busy} onClick={() => setMode("edit")}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16v4z" />
                </svg>
                Edit
              </button>
              <button type="button" disabled={busy || versions.length < 2} onClick={() => setMode(mode === "history" ? "read" : "history")}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 7v5l3 2M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />
                </svg>
                {mode === "history" ? "Section" : "History"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onClose();
                  openChat(`Let's talk about the ${info.title} part of my profile`);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 5h14v10H9l-4 4V5z" />
                </svg>
                Talk it through
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// A text box as tall as its text, so a whole section reads on a phone.
function ProfileTextarea({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={ref} rows={4} value={value} aria-label={label} onChange={(event) => onChange(event.target.value)} />;
}
