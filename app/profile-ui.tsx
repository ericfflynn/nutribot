"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { restoreProfileAction, saveProfileAction } from "./actions";
import { openChat } from "./chat-sheet";
import { PROFILE_SECTIONS, SECTION_INFO, type ProfileEntry, type ProfileSection } from "@/lib/profile-core";
import { parseSection } from "@/lib/profile-core";
import type { ProfileVersion } from "@/lib/profile";
import { ProfilePoints, pointsPreview } from "./profile-points";

// The Profile page (docs/chat-redesign-plan.md, Phase 1), option B of the
// mockup (https://claude.ai/artifact/KLLh6H7eWLApwEAXQ3bunk): interview
// progress, a note when a check-in is due, one row per section with its
// labels; a section opens in place (Text B, Dec 13, 2026) as labeled points,
// to read, edit, or see and restore its history.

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

  if (open) {
    return (
      <div className="profile-page">
        <SectionView
          key={open}
          section={open}
          entry={bySection.get(open) ?? null}
          due={due.includes(open)}
          versions={versions.filter((version) => version.section === open)}
          onClose={() => setOpen(null)}
        />
      </div>
    );
  }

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
                <span className="profile-row-preview">{entry ? pointsPreview(parseSection(entry.body)) : "Not started"}</span>
              </span>
              <svg className="memories-chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </>
          );
          return (
            <button
              key={section}
              type="button"
              className="profile-row"
              onClick={() => {
                setOpen(section);
                window.scrollTo({ top: 0 });
              }}
            >
              {row}
            </button>
          );
        })}
      </section>

    </div>
  );
}

// A section to read, edit or see the history of, in place of the list; an
// empty one opens straight into writing it, with the interview as the other
// way in.
function SectionView({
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

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) return setError(result.error);
    router.refresh();
    onClose();
  }

  const meta = entry ? `${due ? "Check-in due · " : ""}Last checked ${shortDate(entry.checkedAt)} · ${rhythm(section)}` : "Not started";

  return (
    <section className="profile-detail" aria-label={info.title}>
      <button type="button" className="profile-back" onClick={mode === "read" || !entry ? onClose : () => setMode("read")} disabled={busy}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
        {mode === "read" || !entry ? "Profile" : info.title}
      </button>
      <div className="profile-detail-head">
        <h2>{mode === "history" ? `${info.title} history` : info.title}</h2>
        <span>{meta}</span>
      </div>

      {mode === "edit" ? (
        <div className="profile-detail-edit">
          <p className="profile-detail-hint">
            {info.hint} One point per line, as <strong>Label: text</strong>. Start a line with &ldquo;- &rdquo; to tuck a detail under the point above.
          </p>
          <ProfileTextarea value={text} label={info.title} onChange={setText} />
          <p className="profile-detail-hint">At most {info.maxWords} words.</p>
          {error ? <p className="workout-editor-error">{error}</p> : null}
          <button
            type="button"
            className="profile-detail-primary"
            disabled={busy || !text.trim() || text.trim() === entry?.body}
            onClick={() => run(() => saveProfileAction({ section, body: text }))}
          >
            {busy ? "Saving…" : "Save"}
          </button>
          {entry ? (
            <button type="button" className="profile-detail-secondary" onClick={() => setMode("read")} disabled={busy}>
              Cancel
            </button>
          ) : (
            <button type="button" className="profile-detail-secondary" onClick={interview} disabled={busy}>
              Or let the chat ask you questions
            </button>
          )}
        </div>
      ) : mode === "history" ? (
        <ol className="profile-history">
          {versions.map((version, index) => (
            <li key={version.id}>
              <div>
                <strong>{version.reason}</strong>
                <span>
                  {shortDate(version.createdAt)} · {SOURCE_LABELS[version.source] ?? version.source}
                  {index === 0 ? " · current" : ""}
                </span>
                <ProfilePoints points={parseSection(version.body)} />
              </div>
              {index > 0 ? (
                <button type="button" className="text-button" disabled={busy} onClick={() => run(() => restoreProfileAction(version.id))}>
                  Put back
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : entry ? (
        <>
          <div className="profile-detail-card">
            <ProfilePoints points={parseSection(entry.body)} />
          </div>
          {error ? <p className="workout-editor-error">{error}</p> : null}
          <button type="button" className="profile-detail-primary" disabled={busy} onClick={() => setMode("edit")}>
            Edit
          </button>
          <button type="button" className="profile-detail-secondary" disabled={busy || versions.length < 2} onClick={() => setMode("history")}>
            See history
          </button>
          <button
            type="button"
            className="profile-detail-secondary"
            disabled={busy}
            onClick={() => {
              onClose();
              openChat(`Let's talk about the ${info.title} part of my profile`);
            }}
          >
            Talk it through
          </button>
        </>
      ) : null}
    </section>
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
