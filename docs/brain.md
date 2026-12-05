# Chat brain

Status: in production since October 10, 2026. This is the contract between the chat (the Chat tab and the floating sheet), `/api/brain` and Claude.

## Talking and logging

The chat is a health assistant first and a logger second (decided Oct 31, [decisions.md](decisions.md)). Each message is judged: a report of something that happened, a check-in answer or a request to log gets drafts; questions, venting and conversation about their body or life get an answer, observations from their data and recommendations, and no drafts. "Log that" and "just chatting" override. Feelings shared in conversation get a journal offer (`offer: true`), not a card. Check-ins ask about missing habits once and let the rest go.

## How a turn runs

1. The chat sheet (`app/chat-sheet.tsx`) posts `{ message, date }` to `/api/brain`.
2. The route loads the current conversation's last 10 turns and any unsaved drafts from `chat_messages`, then calls `runBrain` (`lib/brain.ts`).
3. `runBrain` calls `runClaude` (`lib/claude-brain.ts`), which uses the Claude Agent SDK. The SDK starts the Claude Code binary, which signs in with `CLAUDE_CODE_OAUTH_TOKEN` (the owner's subscription; issue one with `claude setup-token`). It runs with our system prompt and our tools only: no built-in tools, no settings from disk, no saved sessions.
4. Claude answers in text and calls our tools. The tools run inside the same Vercel function, validate their input with Zod, and build drafts.
5. The route stores the user message and the reply (with its drafts) in `chat_messages` and returns them.
6. Nothing else is written until the owner taps **Save** (or **Update**, for an edit) on a draft (`saveDraftAction` in `app/actions.ts`), which saves the server's stored copy of the draft, never data from the browser.

Model: `claude-sonnet-5-5` at low effort, overridable with `CLAUDE_MODEL`. A turn takes about 5–15 seconds.

## Running in production

- **Token.** `CLAUDE_CODE_OAUTH_TOKEN` is set in Vercel for Production and Preview (sensitive). `claude setup-token` issues one that lasts about a year. When it expires the chat answers with an error; issue a new one and run `vercel env add CLAUDE_CODE_OAUTH_TOKEN production,preview --sensitive --force`, then redeploy. Never set `ANTHROPIC_API_KEY` there: it outranks the token and bills per token.
- **Usage.** Every turn counts against the owner's Claude plan limits, the same pool as Claude Code.
- **Function size.** The SDK runs the Claude Code binary (about 260 MB), over Vercel's standard 250 MB function limit. `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` (Production and Preview) turns on large functions, and `next.config.ts` keeps the SDK unbundled and ships the Linux binary with `/api/brain` (`outputFileTracingIncludes`). A new route that calls Claude needs its own entry there.
- **Latency.** A turn is about 3–15 seconds, a few more on a cold start. The route allows 300 seconds, the Hobby maximum.
- **Testing a preview.** Previews sit behind Vercel's deployment protection; `vercel curl /api/brain --deployment <url> -- ...` gets through it. The route still needs a session cookie.

## Request and response

`POST /api/brain`

```ts
// request
{ message: string, date: "YYYY-MM-DD" }   // date: the day on screen, the default for drafts

// response
{
  message_id: string,                     // the assistant row in chat_messages
  reply: string,                          // text for the thread: paragraphs, "- " lists, **bold**
  drafts: Draft[],
  meta: { model: string, durationMs: number, turns: number }
}
```

`GET /api/brain` returns the current conversation's last 40 messages: `{ messages: { id, role, content, drafts, createdAt }[] }`.

## Memory

Claude remembers nothing between requests. Each turn it sees only what the route sends: the current conversation's last 10 messages, its unsaved drafts, and today's date and time. Since December 4, 2026 each reply also saves what it looked up (`chat_messages.lookups`: its `get_` and `list_` tool calls and results, each cut at 6,000 characters, `lib/lookups.ts`), never sent to the page; the next turns see the last 3 replies' lookups in full and older ones as a line of calls, so a follow-up ("why?") builds on what was read ([chat-redesign-plan.md](chat-redesign-plan.md), Phase 3). **New chat** (`newChatAction`) starts a fresh conversation, and so does a new day: when the latest conversation's last message is from before today (local), `currentConversation` starts another. Old conversations stay in the database but aren't shown or sent. **The profile** (since December 4, 2026, `lib/profile.ts`, [chat-redesign-plan.md](chat-redesign-plan.md)) starts every prompt as `<profile>`, ahead of `<recent_days>`: five sections addressed to the owner, with check-ins due. Tools: `get_profile`, `get_interview_guide` (the interview's instructions, loaded on demand), `draft_profile` (a card of what changes, saved on Save, refused if the section changed meanwhile) and `mark_profile_checked`. Long-term memory is the logged data itself, which Claude reads through its list tools and `get_goals`, plus **memories** (since November 6, 2026, `lib/memories.ts`).

**Recent days:** every turn also starts with `<recent_days>` (`describeRecentDays` in `lib/brain.ts`): the last 7 days of stored body-state headlines, today's in full and earlier days only what wasn't good, and the last 14 days of journal entries, so the chat knows the owner before it calls a tool.

**Memories** ([memory.md](memory.md), v2 since November 24, 2026) are what Claude keeps about the owner in `chat_memories`, one per row: a kind (`preference`, `situation`, `goal`, `fact`, `pattern`) that says how long it lasts, and areas (body-state paths, plus `chat`) that say where it's used. Each turn starts with only the core in `<memories>` (goals, live situations, `chat` preferences, facts while 20 or fewer) and the ones whose `follow_up_on` day has come in `<follow_ups_due>`. The rest ride in a `memories` field on the tools for their area: `get_body_state`, `draft_workout` and `list_workouts` (training), `draft_meal` and `get_goals` (food), `list_habits` and `draft_habits` (habits). The morning call reads training preferences, goals and live situations. A situation needs a review day and fades a week after it unless updated. Unlike everything else the chat writes, memories save right away, with no card: Claude saves what will matter later on its own, and always when told "remember …" (`told`). The reply carries a note for each memory saved or changed (a `memory` entry in its drafts, never a draft: it's already saved), shown as a small "Remembered: …" line with **Undo** (`undoMemoryAction`: a new memory is forgotten, a change reverted). Claude changes memories with `update_memory`, marks situations and goals resolved when they're over and memories forgotten when wrong; rows are never deleted. Memories live in the chat only: there's no page for them; the owner asks what it remembers or tells it to change or forget something.

## Tools

| Tool | Does |
| --- | --- |
| `draft_meal` | Creates or revises (`replaces: id`) a meal draft. One call per meal. With `edits: <macro_entries.id>` the draft corrects that saved meal instead: saving it overwrites the meal's text, items, macros, type, day and time. `eaten_at` (local `HH:MM`) is when it was eaten, for meals logged late or to move one on Today's timeline; left out, it carries over from the draft or saved meal. Each item carries `caffeine_mg` and `added_sugar_g` (added, not natural, sugar), usually 0; the totals sum them. |
| `draft_workout` | Creates or revises a workout draft and matches it to a Fitbit workout. One call per activity. |
| `list_meals` | Read-only: saved meals in a date range, newest first, at most 40, with ids, totals and each item's macros and portion. `search` keeps meals whose text or item names contain every word, and allows ranges up to 365 days (31 without). The prompt has Claude search past meals before estimating one, and reuse a matching meal's items and macros, since the owner repeats meals often. Also how Claude finds a saved meal to edit. |
| `get_goals` | Read-only: daily targets (calories, macros in grams and percent, water oz, the caffeine limit and cutoff, the added sugar limit) and one day's saved totals against them (`target`, `done`, `left`). The calorie target includes that day's workouts (`base_target` + `from_workouts`, as on Today). Open drafts aren't counted. Goals are changed in the Goals panel on Today, not through chat. |
| `draft_journal` | A journal entry draft: kind (morning, evening, other), body in their words, ratings, tags. Mood (1 Very low – 5 Excellent) is the main rating; stress (1 None / relaxed – 5 Overwhelming), energy and soreness are optional. Each is null when unsaid, and stress is never derived from mood or the other way round. Tags are normalized in code (`normalizeTags` in `lib/journal-tags.ts`) against a categorized vocabulary and the owner's earlier tags. With `edits: <journal_entries.id>` the draft rewrites that saved entry instead (the card says Update): saving overwrites its date, kind, text, ratings and tags. With `offer: true` (something shared in conversation, not asked to be journaled) the sheet shows a small **Save to journal** button instead of the card, with **Review** to open the card; a passed-over offer disappears once the reply is revised or discarded. A day can hold several entries of one kind: follow-up notes become new entries, and the chat edits a saved entry only when the owner asks to change it. |
| `draft_habits` | One card with a day's habit logs: each use (intensity 1–3, count or minutes, details, optional start and end times) and each explicit zero. Saving adds the card's logs to the day ("1 more later" is a new card). With `replace_logs: [habit_logs.id]` the card is a correction: saving deletes those logs first, in the same transaction, so "it was 3, not 2" doesn't count 5. The result lists the logs already saved that day with ids, and active habits not logged yet, so Claude can ask. |
| `draft_habit` | Adds a tracked habit or changes one: name, description, measure, direction, scale guide (required for intensity), goal, cutoff, days tracked, archived. A change keeps the habit's logs; the measure can't change once a habit has logs. The owner can also edit habits on the Habits tab. |
| `list_habits`, `list_journal`, `list_habit_logs` | Read-only: tracked habits with descriptions, days and scale guides; journal entries with ids, labeled ratings and tags; each day's habit status (level, uses with log ids, minutes past cutoff, unlogged, or not tracked that day). Ranges up to 92 days. |
| `get_health` | Read-only (`lib/brain-health.ts`): watch data for up to 366 days, one line per day with sleep (duration, stages, bed and wake), HRV, resting HR, SpO2, breathing rate, VO2 max, skin temperature vs baseline, steps, active kcal, zone minutes, the app's Sleep / Recovery / Strain scores and that day's watch workouts (each with minutes per heart-rate zone), then averages over the full days in the range, the range's workout minutes per zone and Fitbit's current zone bpm (`lib/health/zones.ts`), and every weigh-in of the 12 months to the range's end, in pounds, whatever the range (they're sparse). |
| `list_workouts` | Read-only: workouts in a date range (31 days at most), newest first. Each watch workout comes with what it was logged as (name, type, muscles, RPE) and how many duplicate watch recordings it combines ([workout-dedupe.md](workout-dedupe.md)), plus logged sessions with no watch workout; optionally only unlabeled watch workouts. Ignored watch workouts say so. Used for backfill, check-ins and questions about recent training. |
| `draft_zone_goals` | Proposes new weekly heart-rate zone goals (moderate, vigorous, peak minutes, Monday to Sunday) as a card showing old and new, saved on Save (`user_macro_goals`). The same as Edit goals on Training's zone card. |
| `draft_ignore_workout` | Ignores a watch workout (an accidental recording) or restores an ignored one, as a card saved on Save (`workout_ignores`). The same as Ignore and Restore on the Training tab. |

| `get_body_state` | Read-only: the body state for a day ([body-state.md](body-state.md)): physical, mental and lifestyle domains, their areas' statuses and headlines, the signals under them, explanations, and Training's suggestion with illness applied. The prompt has Claude use it first for "how am I doing" and training questions. |
| `list_body_states` | Read-only: stored body states over a range (up to 366 days): each day's domain and area statuses and headlines, plus areas asked for in full by path; with `versions` for one day, every version of it (what the app believed as the day went on). |
| `list_ailments`, `draft_ailment` | Since November 10, 2026 ([ailments.md](ailments.md)): read open and recent ailments (illness, injury, pain) with what they limit; change an ailment or log a past one. Today's reports are lines on the journal card (`draft_journal`'s `ailments`, and `fine_today` for a false alarm). Replaced: |
| `draft_illness`, `list_illness` | Logs how sick the owner is on a day or a run of days (severity 0 Better to 3 Very sick, symptoms from a fixed list, a note), saved to `illness_days` on Save; and reads logged days, episodes, whether they count as sick today and today's watch illness signal. [illness.md](illness.md). |
| `remember`, `update_memory`, `list_memories` | Saves a memory right away (kind, one self-contained sentence, areas, `follow_up_on` (required for a situation), a goal's `target`, `told`); changes one (any of those, or status `resolved` / `forgotten`); finds them by area, kind and words, resolved and stale ones too on request. See Memory. |
| `list_exercises`, `draft_exercise`, `draft_top_set`, `draft_exercise_goal` | The exercise list (the source of truth for lifts and holds: names, aliases, measure, muscles by the body map's names) and the chat's management of it (create, update, merge, delete), notable top sets with their PRs, and goals per exercise. Each change is a card saved on Save ([exercises.md](exercises.md)). `lib/exercises.ts`. |
| `draft_feedback`, `list_feedback` | Queues a bug, change or idea about the app itself (one draft per item, saved to `app_feedback` on Save) for the next dev pass, or changes a saved one (`feedback_id`): rewording, or marking it done or dropped. Items are never deleted. `list_feedback` lists the queue with ids. `lib/feedback.ts`. |

Tools only build drafts, except the memory tools, which save; the rest only read.

## Drafts

```ts
MealDraft = {
  type: "meal", id, date, raw_text,
  meal_type: "breakfast" | "lunch" | "dinner" | "snack" | "dessert",
  eaten_at?: string | null,    // local "HH:MM" eaten; null places it at the save time
  estimate: ParsedMacros,      // same shape as the meal logger; totals summed from items in code
  edits?: { id, date, meal_type, calories, eaten_at } | null,  // the saved meal this corrects, as it was
  saved_id: string | null,     // macro_entries.id once saved (the edited meal's id for an edit)
  discarded?: boolean
}

WorkoutDraft = {
  type: "workout", id, date, raw_text,
  name,                        // "Chest + Triceps"
  workout_type: "strength" | "run" | "walk" | "ride" | "sport" | "pilates" | "yoga" | "class" | "other",
  muscle_groups: MuscleName[], // groups ("Shoulders") and specific muscles ("Rear Delts"); see training-plan.md
  muscle_intensity: { [name]: "light" | "medium" | "hard" }, // only names that differ from the RPE
  counts_as?: ("strength" | "cardio" | "core" | "mobility")[] | null, // split tags, only when the type and muscles don't say it
  rpe: number | null,          // 1–10; "easy" 3–4, "hard" 8, "all-out" 9–10
  duration_min: number | null, // only for untracked workouts
  time_hint: { start: "HH:MM", end: "HH:MM" } | null,
  untracked: boolean,          // "forgot my watch"
  notes, questions[],          // the only question asked is how hard it was
  match: { status: "matched" | "ambiguous" | "none", match: FitbitWorkout | null, alternatives: FitbitWorkout[] },
  linked_by: "auto" | "user" | null,
  saved_id: string | null,     // workout_sessions.id once saved
  discarded?: boolean
}
```

A draft revised in a later reply keeps its id, so the sheet shows only the latest version. Drafts from the last three replies stay revisable. Drafts from those replies that were already saved are passed too (`<saved_drafts>`, with the id each saved as), so "add that I was stressed" right after tapping Save edits the saved journal entry (`edits`) or corrects the saved habit logs (`replace_logs`) instead of drafting a duplicate. Revising a saved draft by `replaces` returns an error that points to those. Until October 19, 2026 saved journal and habit cards could only be added to, which left some days with more than one entry.

## Matching workouts to Fitbit

Claude supplies the clues: type, date, an optional time window, and whether the watch was worn. `chooseMatch` in `lib/workouts.ts` does the matching:

1. Candidates are that day's Fitbit workouts of a fitting type that no session or other open draft has claimed. Types map as: strength → WEIGHTLIFTING, WEIGHTS, CORE_TRAINING, AEROBIC_WORKOUT; sport → TENNIS, GOLF, SPORT; pilates → PILATES; yoga → YOGA; class → AEROBIC_WORKOUT, PILATES, YOGA; run, walk and ride to their own types. Candidates come from `health_workouts`, so duplicate recordings never compete with each other.
2. A time hint narrows to workouts overlapping the window (±15 minutes).
3. Same-day logs with no hint prefer the workout that most recently ended before the message.
4. One candidate left is `matched`; several is `ambiguous` with a best guess. The card's **Change** picker lists the rest, plus "link it later".
5. Nothing found today: the brain runs an exercise-only health sync once and tries again.
6. Saved without a link, a session is `pending`. After every sync that includes exercise, `autoLinkPendingSessions` links pending sessions that have exactly one candidate. Ambiguous ones stay pending.

Tested against the Fitbit history (June–October 2026): with the type filter, 43 of 45 lifting days have a single candidate, and sport, class and run days always do.

**Backfill.** Drafts carry their own date, so "label last week: Monday chest and tris hard, Wednesday legs" makes one draft per day, each matched on its own date. Claude can call `list_workouts` and pass `fitbit_workout_id` when a description clearly points at one workout ("the 6 pm lift on Tuesday").

## Tables

`supabase/schema.sql` has the definitions.

- `chat_conversations`: one row per conversation; the latest is current unless its last message is from an earlier day.
- `chat_messages`: the messages, each in a conversation. Assistant rows carry their drafts in `drafts` (JSONB).
- `workout_sessions`: one row per logged workout. `match_status` is `linked` (with `health_record_key`), `pending` or `untracked`. A unique index stops one Fitbit workout from being linked twice.
- `macro_entries.meal_type`: set for meals saved from chat.
- `chat_memories`: the chat's memories about the owner (kind, content, status active / resolved / forgotten, `told`, `follow_up_on`).

## Trying it

- `npm run brain -- "chest and tris, hard"` runs one turn in the terminal. It reads the database but writes nothing: no chat rows, no sync, no memories (the reply still shows what it would have remembered). Add `--date YYYY-MM-DD` to log against another day.
- `npm run dev`, then tap **Chat** on any tab.
