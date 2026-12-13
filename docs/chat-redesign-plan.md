# Chat redesign: a chat that knows you (plan)

Status: **plan** (December 4, 2026). Supersedes parts of [dreaming.md](dreaming.md) (see Decided). Builds on [memory.md](memory.md) and [brain.md](brain.md). Feedback 2b19f99a, 7572e3c9, a6c03a58.

## Why

The chat works as a logging tool, and it reads like one (the owner, December 4, 2026: "it really isn't conversational and it feels robotic with how it does CRUD").

- **The prompt is a data-entry manual.** About 6,800 words, roughly 90% logging rules (caffeine values, muscle names, draft ids). Who the owner is and how to talk with them get a few sentences. The size is normal for a tool-heavy assistant (Cursor's is about 10k tokens, Claude.ai's 16-24k); what's in it is the problem.
- **It doesn't know the owner.** Twelve one-line memories, no goals with their why, no picture of their life.
- **Every turn starts cold.** Each message is a fresh run (`persistSession: false`: the SDK keeps no session, and on Vercel a session file wouldn't survive between requests anyway). Only each reply's text and drafts are saved, and the last 10 messages are pasted in as one block of plain text. Within a message Claude sees everything its tools return; by the next message that's gone. Ask "how did I sleep?" and it reads the full night; ask "why?" and it has only its own three-sentence summary, so it looks again or answers shallowly. The thread also resets every day.
- **Low effort.** The chat runs at the lowest effort setting, which suits drafting a meal, not a conversation.
- **The morning brief sees one day.** It gets today's body state in detail, two journal entries and training memories; no trend, no chat, no life.

## Principles

- **The owner first, rules second.** The always-on context is mostly about the owner: who they are, where they're going, what's going on. Rules for logging load when they're needed.
- **Right altitude** (Anthropic, Effective context engineering for AI agents): guidance and judgment, not if-then rules for every case.
- **A small always-on core, the rest on demand** (the Letta/MemGPT model): the profile is core memory; the database and tools are the archive.
- **What's inferred is proposed; the owner approves.** Nothing Claude works out about them enters the profile without their yes.
- **Logging stays as good as it is.** Every change is checked against real phrasings before it ships.

## Phase 1: The profile

Progress (December 4, 2026): storage, the chat's tools and the interview guide, the proposal card, and the profile in every chat prompt are built. The Profile page followed the same day (`/profile`, opened from the chat's header in place of Memories; edit a section, see its history and put back an earlier version, which also covers undoing a save). Later that day the owner chose to start fresh: memories were retired (marked forgotten), the chat stopped saving and reading them, the morning call reads the profile instead, and Profile replaced the Chat tab. Still to do: the body state still has a slot for situations from memories, now always empty; it should read the profile's Now instead.

One document about the owner, in prose sections, always in context for the chat and the morning call.

| Section | What | Changes |
| --- | --- | --- |
| Direction | What they want their life to be about | Rarely |
| Goals | Each goal with its why, its horizon and the direction it serves | Monthly |
| Now | What's going on: work, relationships, stress, each with a review date | Weekly |
| People | Who's who | Occasionally |
| What works | Patterns, preferences, how they like to be talked to | Growing |

- **Length:** about 800-1,000 words in all, each section with its own cap, so it can't sprawl.
- **Versions:** every change is kept with what changed and why; any version can be restored.
- **Profile page:** read it, edit any section directly (the owner's words are theirs), see its history. Replaces the read-only "About you" planned in dreaming.md, on the Memories page.
- **Seeded by an interview:** one longer conversation in which the chat asks about direction, goals, life and people, then drafts the profile for the owner to review.
- **Today's memories:** retired (December 4, 2026); the profile starts fresh, and training preferences come back through What works.
- **Changing it in chat:** when the owner says something that belongs in it, the chat proposes the edit (the section, before and after) and it applies when they accept. A direct instruction ("add that…", "my goal is now…") counts as accepting.

**Screens** (picked December 4, 2026, from the mockups at https://claude.ai/artifact/KLLh6H7eWLApwEAXQ3bunk):
- **Profile page: sections at a glance** (option B). Interview progress on top ("4 of 5 sections done", Keep going in chat) until every section is filled; a note when a section is due for its check-in; one row per section with a one-line preview and a "Check-in due" tag; tap for the full text, Edit and history.
- **Proposal card: what changes** (option A). The section's name, the sentences that go (struck through) and the ones that come in (+), then Save, Edit, Not now. A save can be undone. A new section from the interview is all + lines.

**Storage:** `profile_sections` (one row per section: its text, when it was last changed and last checked) and `profile_versions` (every version with its reason and source: interview, chat, page, dream). Undo restores the previous version. Review rhythms live in code.

### The interview and keeping it current

The profile is never finished. The interview starts it; the chat keeps it current from then on.

- **Addressed to the owner** ("You want to…", "Right now you're…"), as if the chat were telling them what it knows. Claude reads it the same way.
- **Nothing held back by default.** Sensitive things (a hard relationship, health worries, money) go in like anything else; the chat uses judgment about when to bring them up, as a friend would.
- **Started in chat, a section at a time.** "Let's do my profile" (later a button on the Profile page) starts it. One question at a time with real follow-ups; it reads memories, journal, goals and habits first so it asks better questions, but writes only from the owner's answers. Any question can be skipped.
- **Each section ends in a card:** the chat drafts the section, the owner edits or saves it. Saved sections are the progress: "keep going on my profile" picks up at the next empty one, days later if they like.
- **Kept current as life changes:** when something said in chat changes a section (a new job, a goal dropped, a situation over), the chat proposes the edit as a card then and there.
- **Routine check-ins:** each section has a review rhythm (Now weekly, Goals monthly, Direction and People every few months, What works as it grows). When one is due, the chat asks about it once, in the morning check-in or the next conversation ("Is the launch still the big thing this week?"), and proposes any change. Dreaming (Phase 5) adds proposals from what it notices.

## Phase 2: The core prompt

Rewrite the chat's system prompt around the profile, at about 2,000 words:

1. **Who it is and how it talks** (~300): a coach who knows them, conversational and curious, with opinions; warm and direct.
2. **The profile.**
3. **How it works** (~300): read the data before answering, draft when they report something, talk when they're talking, propose profile changes.
4. **The areas** (~200): one line each for meals, workouts, check-ins and journal, habits, ailments and illness, exercises, feedback, pointing to their rules.

The domain rules move out of the prompt into instructions loaded when the chat is about to draft in that area: a `get_rules` tool, or the tool descriptions themselves, whichever tests better. The rules don't change, only when they're read.

**Testing first.** Before rewriting, collect about 20 real phrasings (a meal, a workout, a vent, a question, a mixed report and question, a check-in answer, a correction) and keep them as a test set, outside the repo (see Privacy). Run each through `npm run brain` against the old prompt and the new one. Logging must be at least as accurate; conversation is judged by the owner.

Built December 4, 2026. The core prompt is about 1,700 words (from about 6,800). The rules come from `get_rules`, and code holds the chat to it: a drafting tool refuses until its area's rules were read this turn or are in a recent reply's lookups (`lib/brain-rules.ts`). The journal offer stayed in the core prompt, since it's about conversation rather than logging: with it in the rules, venting got no offer. `npm run eval:chat` replays the private set (25 messages) dry. Against the old prompt, drafts matched apart from one improvement (a top set it had missed). Replies were more personal; the median turn went from 8 to 9 seconds at medium effort.

## Phase 3: Real conversations

- **The chat remembers its own work** within a conversation: each reply's tool calls and results (what it looked up) are saved on its `chat_messages` row (a `lookups jsonb` column, built December 4, 2026, collected in `runClaude` from the stream it already reads) and written into the next messages' history, the way drafts already are. Not the SDK's `SessionStore`/`resume` (alpha, replays whole sessions, more moving parts) and not hand-built native turns (`query()` takes only user messages). Replay is bounded (the owner, December 4, 2026: not every thread ever):
  - the last few exchanges (about 3) with their full tool results;
  - earlier today as text, each tool result cut to a line ("read sleep for Dec 3");
  - nothing before today; the profile and the continuity choice below carry what lasts.
- **Effort:** medium for every turn (the owner, December 4, 2026); judging effort by message wasn't worth the machinery.
- **Across days** (decided December 4, 2026): each day's thread starts fresh, and once a conversation is left behind Claude writes a note on it (`chat_conversations.summary`, `lib/chat-summaries.ts`): a few sentences on what was talked about, how they seemed, what was decided and what's open. The chat and the morning call read the last 7 days' notes as `<recent_conversations>`. Built December 4, 2026.

## Phase 4: The morning brief

- Reads the profile.
- Gets `<last_7_days>`: one line a day with sleep, recovery, strain, workouts (what and how hard), calories and protein against goal, water, habits, mood, and that day's call.
- Its note can draw on their life, not only training, within the same length.

Built December 4, 2026: the call reads the profile, `<last_7_days>` (`lib/body-state/last-days.ts`, from each day's stored state and the next day's "yesterday") and `<recent_conversations>`.

## Phase 5: Dreaming

The nightly pass in [dreaming.md](dreaming.md), changed: instead of applying changes with Undo, it **proposes** profile edits and new or retired memories, each with its reason and evidence. Proposals wait for the owner (in the morning check-in or on the Profile page) and apply only when accepted. What's declined is shown to later nights so it isn't proposed again. It should also read the check-ins and the owner's answers (`chat_messages.kind = 'checkin'`, Dec 13, 2026) to improve what later check-ins ask: what lands, what doesn't, what to follow up on. Tidying that changes no meaning (merging exact duplicates) may still apply on its own; to settle when it's built.

## Privacy

The repo is public. Everything about the owner stays in the database; the repo holds only code and made-up examples.

- **The profile** (direction, goals, people, life) lives only in Postgres. No doc, test, seed or commit quotes it.
- **Lookups** are the owner's data and stay in `chat_messages`, like meals and journal entries.
- **The test set** of real phrasings lives in a gitignored folder (`evals/private/`) or the database; anything committed is a made-up paraphrase.
- **Prompts** (the core prompt, the interview, dreaming) use made-up examples only, never real names, goals or situations.
- **Docs and decisions** describe the design, not the owner's life; quotes are about the app ("it feels robotic"), not about them.

## Order

1 → 2 → 3 → 4 → 5. Phase 1 comes first because everything reads the profile. Phase 4's seven-day view doesn't depend on the profile and could ship early.

## Decided (December 4, 2026)

- **The profile is prose sections**, versioned, not structured rows.
- **Inferred changes are proposed and approved**, not applied with Undo. Replaces dreaming.md's "hands off" goal for anything that changes what the app believes about the owner.
- **The profile is seeded by a chat interview**, a section at a time, then kept current: edits proposed when things change, and each section checked on its own rhythm.
- **Addressed to the owner** ("You want…"), and **nothing held back by default**: the chat uses judgment about when to raise sensitive things.
- **No agent framework.** The Claude Agent SDK stays; the change is in context, memory and prompt.
- **What the chat looked up is stored** with each reply and replayed for the last few exchanges, in our own column, not through SDK sessions: the least new machinery (the owner: no janky stuff or tech debt).

## Open questions

- **Where proposals show:** the morning check-in, the Profile page, or both.
- **The profile's word caps per section,** tuned once the interview has filled it.
