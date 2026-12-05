// The owner's profile (docs/chat-redesign-plan.md, Phase 1): prose sections
// addressed to them, always in the chat's context. This file is the pure
// part (sections, check-in rhythm, the card's diff); lib/profile.ts stores it.

export const PROFILE_SECTIONS = ["direction", "goals", "now", "people", "what_works"] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number];

// about is for Claude; hint is what the Profile page asks the owner.
export const SECTION_INFO: Record<ProfileSection, { title: string; about: string; hint: string; checkEveryDays: number | null; maxWords: number }> = {
  direction: { title: "Direction", about: "what they want their life to be about", hint: "The bigger picture: the life you want and what matters most to you.", checkEveryDays: 90, maxWords: 150 },
  goals: { title: "Goals", about: "each goal with its why, its horizon and the direction it serves", hint: "What you're working toward, why it matters, and by when.", checkEveryDays: 30, maxWords: 250 },
  now: { title: "Now", about: "what's going on: work, relationships, stress, health, plans", hint: "What's going on lately: work, home, health, what's coming up.", checkEveryDays: 7, maxWords: 200 },
  people: { title: "People", about: "who's who in their life and what each is to them", hint: "The people in your life and who they are to you.", checkEveryDays: 90, maxWords: 250 },
  what_works: { title: "What works", about: "patterns, preferences and how they like to be talked to", hint: "How you like to be talked to, how you like to train, what helps and what throws you off.", checkEveryDays: null, maxWords: 250 }
};

export type ProfileEntry = { section: ProfileSection; body: string; updatedAt: string; checkedAt: string };

export function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

// Whole days between two local dates or timestamps (YYYY-MM-DD first).
function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);
}

// Sections whose check-in is due on `today` (local YYYY-MM-DD).
export function dueSections(entries: readonly ProfileEntry[], today: string): ProfileSection[] {
  return entries
    .filter((entry) => {
      const every = SECTION_INFO[entry.section].checkEveryDays;
      return every !== null && daysBetween(entry.checkedAt, today) >= every;
    })
    .map((entry) => entry.section);
}

function sentences(text: string) {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((part) => part.trim())
    .filter(Boolean);
}

// What a proposal changes, sentence by sentence: what goes and what comes in.
export function sectionChanges(before: string | null, after: string) {
  const old = sentences(before ?? "");
  const next = sentences(after);
  return { removed: old.filter((line) => !next.includes(line)), added: next.filter((line) => !old.includes(line)) };
}

// The <profile> block every chat turn and the morning call start from.
export function describeProfile(entries: readonly ProfileEntry[], today: string) {
  const bySection = new Map(entries.map((entry) => [entry.section, entry]));
  const due = new Set(dueSections(entries, today));
  const lines = PROFILE_SECTIONS.map((section) => {
    const entry = bySection.get(section);
    const info = SECTION_INFO[section];
    if (!entry) return `## ${info.title}\n(not written yet)`;
    const checked = `last checked ${entry.checkedAt.slice(0, 10)}${due.has(section) ? ", check-in due" : ""}`;
    return `## ${info.title} (${checked})\n${entry.body}`;
  });
  return `<profile>\n${lines.join("\n\n")}\n</profile>`;
}
