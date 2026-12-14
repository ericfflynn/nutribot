// The owner's profile: storage, the chat's tools and its instructions
// (docs/chat-redesign-plan.md, Phase 1). The pure parts are in
// profile-core.ts. Everything about the owner lives in the database; this
// file holds only made-up examples (the repo is public).
import { tool } from "@anthropic-ai/claude-agent-sdk";
import type { Pool } from "pg";
import { z } from "zod";
import { POINT_FORMAT, PROFILE_SECTIONS, SECTION_INFO, dueSections, formatProblem, sectionChanges, wordCount, type ProfileEntry, type ProfileSection } from "./profile-core";

type Queryable = Pick<Pool, "query">;

const TIME_ZONE = () => process.env.APP_TIME_ZONE || "America/New_York";

// A proposed new text for one section. before is the text it replaces (null
// for a new section); saving checks it still matches, so a stale card can't
// overwrite a newer edit.
export type ProfileDraft = {
  type: "profile";
  id: string;
  section: ProfileSection;
  before: string | null;
  after: string;
  reason: string;
  source: "interview" | "chat";
  saved_id: string | null;
  discarded?: boolean;
};

export async function getProfile(db: Queryable, userName: string): Promise<ProfileEntry[]> {
  const { rows } = await db.query<ProfileEntry>(
    `
    select section, body,
      to_char(updated_at at time zone $2, 'YYYY-MM-DD"T"HH24:MI') as "updatedAt",
      to_char(checked_at at time zone $2, 'YYYY-MM-DD"T"HH24:MI') as "checkedAt"
    from public.profile_sections
    where user_name = $1
    `,
    [userName, TIME_ZONE()]
  );
  return rows.sort((a, b) => PROFILE_SECTIONS.indexOf(a.section) - PROFILE_SECTIONS.indexOf(b.section));
}

// Saves a section's new text and keeps the version. Returns the version id.
export async function saveProfileSection(
  db: Queryable,
  userName: string,
  input: { section: ProfileSection; body: string; reason: string; source: "interview" | "chat" | "page" | "dream"; before?: string | null }
) {
  if (input.before !== undefined) {
    const { rows } = await db.query<{ body: string }>(
      `select body from public.profile_sections where user_name = $1 and section = $2 for update`,
      [userName, input.section]
    );
    if ((rows[0]?.body ?? null) !== input.before) {
      throw new Error("This section changed since the card was made. Ask the chat to propose it again.");
    }
  }
  await db.query(
    `
    insert into public.profile_sections (user_name, section, body) values ($1, $2, $3)
    on conflict (user_name, section) do update set body = excluded.body, updated_at = now(), checked_at = now()
    `,
    [userName, input.section, input.body]
  );
  const { rows } = await db.query<{ id: string }>(
    `
    insert into public.profile_versions (user_name, section, body, reason, source)
    values ($1, $2, $3, $4, $5)
    returning id::text
    `,
    [userName, input.section, input.body, input.reason, input.source]
  );
  return rows[0].id;
}

export type ProfileVersion = { id: string; section: ProfileSection; body: string; reason: string; source: string; createdAt: string };

// Every section's versions, newest first, for the Profile page's history.
export async function listProfileVersions(db: Queryable, userName: string): Promise<ProfileVersion[]> {
  const { rows } = await db.query<ProfileVersion>(
    `
    select id::text, section, body, reason, source,
      to_char(created_at at time zone $2, 'YYYY-MM-DD"T"HH24:MI') as "createdAt"
    from public.profile_versions
    where user_name = $1
    order by created_at desc
    limit 200
    `,
    [userName, TIME_ZONE()]
  );
  return rows;
}

export async function getProfileVersion(db: Queryable, userName: string, id: string): Promise<ProfileVersion | null> {
  const { rows } = await db.query<ProfileVersion>(
    `select id::text, section, body, reason, source, created_at::text as "createdAt" from public.profile_versions where user_name = $1 and id = $2::uuid`,
    [userName, id]
  );
  return rows[0] ?? null;
}

// The owner confirmed a section is still right: its check-in restarts.
export async function markSectionChecked(db: Queryable, userName: string, section: ProfileSection) {
  const { rowCount } = await db.query(`update public.profile_sections set checked_at = now() where user_name = $1 and section = $2`, [
    userName,
    section
  ]);
  return (rowCount ?? 0) > 0;
}

export const PROFILE_TOOLS = ["get_profile", "get_interview_guide", "draft_profile", "mark_profile_checked"];

export const PROFILE_PROMPT = `## Their profile
- <profile> is what you know about them, in sections addressed to them ("You want…"): ${PROFILE_SECTIONS.map((section) => `${SECTION_INFO[section].title} (${SECTION_INFO[section].about})`).join("; ")}. Start from it in every conversation, as someone who knows them. Nothing in it is off limits; use judgment about when to raise sensitive things, as a good friend would.
- Every section is written as labeled points: ${POINT_FORMAT} Address them ("You want…"). When you change a section, keep its other points word for word.
- It's never finished. When they tell you something that changes a section (a new job, a goal dropped or reached, a situation over, someone new in their life), call draft_profile with that section's whole new text and a short reason. Keep the rest of the section as it was; change only what their words support. Never write in something they didn't say or clearly confirm: what you infer, you ask about first. Never put a count, streak or time-since in it ("two weeks into quitting", "10 days clean", "third week of the program"): it goes stale the day after, and a wrong one about something they're fighting for does real harm. Write the goal and what's true about it instead ("You're quitting nicotine; slips come in social settings, usually with drinks"), or a start date they gave you. Before you write anything about a tracked habit (nicotine, drinks, any of them) into a section, check it against list_habit_logs; when the logs and what you were about to write disagree, ask them.
- Some of your messages are ones you started: check-ins through the day, the evening wind-down, the morning brief (your message with none of theirs right before it). Their answer to one is how you get to know them better over time. When it changes a section (how the raise went, a new stressor, a goal moving), call draft_profile then, as above. When they react to the check-ins themselves (more of these, stop asking about work, ask about the gym, not before noon), that belongs in What works: draft_profile there too, so later check-ins follow it.
- A section marked "check-in due" hasn't been confirmed in a while. Ask about one due section once, briefly, when it fits the conversation ("Is the launch still the big thing this week?"). If they say it's still right, call mark_profile_checked; if something changed, draft_profile.
- The interview fills the profile a section at a time. When they want to start or continue it ("let's do my profile", "keep going on my profile"), or a section they bring up is empty, call get_interview_guide (unless it's already in your recent lookups) and follow it.`;

const INTERVIEW_GUIDE = `# Profile interview

You're getting to know them properly, a section at a time, in the order Direction, Goals, Now, People, What works. Start with the first empty section (get_profile shows which), unless they pick one.

## How to run it
- One question at a time. Short, warm, curious; follow what they say rather than a script. A follow-up beats a new topic: "why does that matter to you?", "what would that look like a year from now?", "what's getting in the way?".
- Before the first question, read what you already have (the rest of <profile>, list_journal for the last month, get_goals, list_habits) so you ask better questions and don't ask what you know. Name what you noticed when it helps ("You've journaled a lot about work lately; is that where your head is?"). Write the section only from what they tell you in this conversation or have clearly told you before. No counts, streaks or "X weeks in" (see Their profile); and don't state one to them while interviewing unless you've just counted it from list_habit_logs.
- About 3-6 questions per section. When you have enough, say so and call draft_profile with source interview: the whole section as labeled points (see Their profile), addressed to them ("You want…", "Right now you're…"), under the section's word limit. Then ask whether to go on to the next section or stop for now.
- They can skip any question or section ("pass", "not now"). Don't push. Saved sections are the progress; another day picks up at the next empty one.
- Keep your own messages short. This is about them.

## What each section holds (made-up examples)
- Direction: the life they want and what matters most.
  Health: You want to be strong and healthy into your fifties.
  Work: You want work you're proud of.
  People: You want real time with the people close to you.
- Goals: each goal with its why and horizon, and how it serves the direction.
  Leaner, still strong: Get leaner while keeping your strength by spring, because you feel sharper and more confident when you do.
- Now: what's going on in work, home, health and plans, and how it's weighing on them.
  Work: A big launch runs through mid-December, and sleep has been taking the hit.
  Sam: You want more time with Sam, who's stretched thin.
  - Plan one real date a week.
- People: who matters and who they are to them.
  Alex: Your younger brother in Boston; you talk most Sundays.
- What works: how they like to be talked to, what helps and what derails them.
  Talk: Straight talk; short replies when you're venting.
  Sleep: Late screens cost you sleep.

## Questions to draw from
- Direction: "If the next few years go really well, what does your life look like?" "What do you want more of? Less of?" "What would you regret not doing?"
- Goals: "What are you working toward right now?" then for each: "Why that one?" "By when?" "How will you know you got there?"
- Now: "What's taking up most of your head lately?" "How are work and home?" "Anything coming up soon that matters?"
- People: "Who are the people closest to you?" "Who do you see or talk to most?" "Anyone I should know about when you mention them?"
- What works: "How do you like me to talk to you?" "When you're having a rough stretch, what actually helps?" "What reliably throws you off?"`;

type DraftSlot = { id: string } | { error: string };

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

export function profileTools(context: {
  db: Pool;
  userName: string;
  today: string;
  resolveDraftId: (replaces: string | undefined) => DraftSlot;
  putDraft: (draft: ProfileDraft) => void;
  dryRun?: boolean; // npm run brain, evals: mark_profile_checked writes nothing
}) {
  const { db, userName, today, resolveDraftId, putDraft, dryRun = false } = context;
  const section = z.enum(PROFILE_SECTIONS);

  const getProfileTool = tool(
    "get_profile",
    "Their profile, section by section, with when each was last changed and checked, which check-ins are due, and which sections are empty.",
    {},
    async () => {
      const entries = await getProfile(db, userName);
      const due = new Set(dueSections(entries, today));
      const bySection = new Map(entries.map((entry) => [entry.section, entry]));
      return text(
        PROFILE_SECTIONS.map((name) => {
          const entry = bySection.get(name);
          return entry
            ? { section: name, body: entry.body, updated: entry.updatedAt.slice(0, 10), checked: entry.checkedAt.slice(0, 10), check_in_due: due.has(name), max_words: SECTION_INFO[name].maxWords }
            : { section: name, empty: true, max_words: SECTION_INFO[name].maxWords };
        })
      );
    },
    { annotations: { readOnlyHint: true } }
  );

  const getGuide = tool(
    "get_interview_guide",
    "How to run the profile interview: order, style, what each section holds, questions to draw from.",
    {},
    async () => text(INTERVIEW_GUIDE),
    { annotations: { readOnlyHint: true } }
  );

  const draftProfile = tool(
    "draft_profile",
    "Propose a section's new text, shown as a card of what changes; it's saved only when they tap Save.",
    {
      section,
      body: z.string().min(1).describe(`The whole section as it should read, addressed to them: ${POINT_FORMAT}`),
      reason: z.string().min(3).max(120).describe('Why it changes, short: "The launch is done", "Written in the interview".'),
      source: z.enum(["interview", "chat"]),
      replaces: z.string().optional().describe("Id of an open profile draft this revises.")
    },
    async (args) => {
      const target = resolveDraftId(args.replaces);
      if ("error" in target) return { ...text(target.error), isError: true };
      const after = args.body.trim();
      const problem = formatProblem(after);
      if (problem) return { ...text(`${problem} Write it as ${POINT_FORMAT}`), isError: true };
      const limit = SECTION_INFO[args.section].maxWords;
      if (wordCount(after) > limit) {
        return { ...text(`That's ${wordCount(after)} words; ${SECTION_INFO[args.section].title} holds at most ${limit}. Tighten it.`), isError: true };
      }
      const current = (await getProfile(db, userName)).find((entry) => entry.section === args.section);
      const before = current?.body ?? null;
      const { removed, added } = sectionChanges(before, after);
      if (!removed.length && !added.length) return { ...text("That's what the section already says."), isError: true };
      putDraft({ type: "profile", id: target.id, section: args.section, before, after, reason: args.reason.trim(), source: args.source, saved_id: null });
      return text({ draft_id: target.id, removed: removed.length, added: added.length });
    }
  );

  const markChecked = tool(
    "mark_profile_checked",
    "Record that they confirmed a section is still right, so its check-in restarts. Only after they say so.",
    { section },
    async (args) =>
      (dryRun ? (await getProfile(db, userName)).some((entry) => entry.section === args.section) : await markSectionChecked(db, userName, args.section))
        ? text(`${SECTION_INFO[args.section].title} is checked.`)
        : { ...text("That section isn't written yet."), isError: true }
  );

  return [getProfileTool, getGuide, draftProfile, markChecked];
}
