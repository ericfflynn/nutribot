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

// How a section is stored (Dec 13, 2026, option B of the reading mockup):
// one point per line as "Label: text"; a line starting with "-" sits under the
// point above it. Labels are short ("Work", "Jordan", "Half marathon"), so the
// Profile page can list them and show each point under its own heading.
export type ProfilePoint = { label: string | null; text: string; subs: string[] };

export const POINT_FORMAT = `one point per line as "Label: text", where the label is 1-3 words naming what the point is about (Work, Jordan, Half marathon, Sleep); a line starting with "- " sits under the point above it, for a detail or step that belongs to it. No other markdown, no blank lines, no paragraphs.`;

const LABEL = /^([^:.!?]{1,32}):\s+(.+)$/;
const SUB = /^\s*[-•*]\s+/;

function clean(text: string) {
  return text.replace(/\*\*/g, "").trim();
}

function labeled(line: string): ProfilePoint {
  const match = LABEL.exec(line);
  if (match && match[1].trim().split(/\s+/).length <= 4) return { label: clean(match[1]), text: clean(match[2]), subs: [] };
  return { label: null, text: clean(line), subs: [] };
}

// A section's text as points. Text written before the format (paragraphs, a
// plain dash list) still reads: each paragraph or dash line is a point
// without a label.
export function parseSection(body: string): ProfilePoint[] {
  const lines = body.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
  const anyLabel = lines.some((line) => !SUB.test(line) && LABEL.test(line.trim()));
  const points: ProfilePoint[] = [];
  for (const line of lines) {
    const sub = SUB.test(line);
    const text = line.replace(SUB, "").trim();
    if (sub && anyLabel && points.length) points[points.length - 1].subs.push(clean(text));
    else points.push(labeled(text));
  }
  return points;
}

export function formatPoint(point: ProfilePoint) {
  return [`${point.label ? `${point.label}: ` : ""}${point.text}`, ...point.subs.map((sub) => `- ${sub}`)].join("\n");
}

// Why a section's text doesn't follow the format, or null when it does.
export function formatProblem(body: string): string | null {
  const lines = body.split("\n").filter((line) => line.trim());
  if (!lines.length) return "It's empty.";
  if (SUB.test(lines[0])) return 'It starts with a "- " line; a detail needs a point above it.';
  const unlabeled = lines.filter((line) => !SUB.test(line) && !labeled(line.trim()).label);
  if (unlabeled.length) return `Every point needs a short label ("Work: ..."): ${unlabeled.map((line) => `"${line.slice(0, 40)}"`).join(", ")}.`;
  return null;
}

// What a proposal changes, point by point: the points that go and the ones
// that come in (a point whose label stays but whose text changes is both).
export function sectionChanges(before: string | null, after: string) {
  const old = parseSection(before ?? "");
  const next = parseSection(after);
  const key = (point: ProfilePoint) => formatPoint(point);
  const oldKeys = new Set(old.map(key));
  const nextKeys = new Set(next.map(key));
  return { removed: old.filter((point) => !nextKeys.has(key(point))), added: next.filter((point) => !oldKeys.has(key(point))) };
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
