# Journal, habits and reminders plan

Status: built October 10, 2026 (journal, habits, Habits tab, reminders). Upgraded October 12, 2026: mood first with optional stress, categorized tags with filters, editing habits and their entries, habit frequency, configurable reminders with snooze, conversational check-ins.

## Goal

Morning and evening check-ins in chat that record how the day went (stress, energy, soreness), plus habits the owner wants to watch (weed, nicotine, alcohol, reading, late gaming). After a few weeks, compare them against sleep, HRV and recovery: "nights with heavy nicotine use, recovery averages 9 points lower the next morning."

Everything is private ([mvp-plan.md](mvp-plan.md#privacy-stance)). The chat brain may read all of it.

## Journal

The owner writes or dictates an entry in chat, as often as he likes; morning and before bed are the usual times. Claude drafts the entry, and he saves it like a meal.

`journal_entries`, one row per entry:

| Column | Notes |
| --- | --- |
| `entry_date` | Local date the entry is about. A 1 am entry about the previous evening belongs to the previous day; Claude decides from the text. |
| `kind` | `morning`, `evening` or `other`. |
| `body` | The entry in his words, lightly cleaned up (typos, filler); never summarized away. |
| `mood` | The main rating, 1–5: Very low, A little down, Neutral / okay, Good, Excellent. |
| `stress` | Optional, 1–5: None / relaxed, Mild, Moderate, High, Overwhelming. Pressure or strain, not mood. |
| `energy`, `soreness` | Optional, 1–5. |
| `tags` | One to four tags for what came up, normalized (see Tags). |

Every rating is null when unrecorded, never 0, and Claude never derives stress from mood or mood from stress: they stay separate for later correlation. Labels show next to the numbers everywhere ("Mood 4 · Good").

### Tags

`lib/journal-tags.ts` holds a small vocabulary in categories: Work, Relationships, Health, Exercise, Sleep, Social, Personal Growth, Other. Claude prefers those tags and adds a custom one only for something specific ("sore legs"). Every tag is normalized on save and on read (lowercase, no `#`, synonyms such as "bad sleep" → "poor sleep", plurals folded onto known tags), so variants count as one. Custom tags fall into a category by keyword.

The Journal card on the Habits tab loads 90 days, shows tags grouped by category with counts, and filters by a tag. With a tag picked, it shows average mood and stress with that tag against the rest. Each entry opens to fix its mood, stress and tags (picked by category or typed); the text stays as written.
| `created_at` | When it was saved. |

The morning prompt leans toward sleep and soreness; the evening one toward the day, stress and habits.

### key:value tags (agreed October 17, 2026; built November 10, 2026 with feelings added, [journal-tags.md](journal-tags.md))

Free tags drifted (28 entries, 28 different tags, many repeating data the app already has). They become structured `key:value` pairs so trends can be read per key ("every `work:` day") and per value ("`work:deadline` days").

| Key | Starter values |
| --- | --- |
| `work` | deadline, meetings, focused, busy, slow, off |
| `social` (friends) | friends, party, hosting, game night |
| `relationship` | date, quality time, conflict, apart |
| `family` | visit, call, conflict |
| `health` | sick, headache, doctor, plus one-off symptoms |
| `leisure` | reading, tv, outdoors, gaming, golf |
| `stressor` | money, errands, plans, news |

- Keys are fixed; chat never invents one. Values come from the list or the owner's earlier values for that key; a one-off value is fine but always sits under a key (`health:canker sore`).
- No numbers: a tag is a key and a word.
- Tags stay neutral. How the day felt comes from the journal's mood and stress ratings, so trends read "mood on `family:visit` days".
- No tags for what other data already covers: workouts, sleep, drinks. Soreness and pain move to the body log below.
- The existing entries get mapped into the new keys; the "sore X" tags become body log entries.

### Planned: body log for soreness and pain (agreed October 17, 2026, not built)

One simple log, logged through chat (a card to Save, like everything else): a body part, **sore** or **pain**, and **mild** or **bad**, on a date. Soreness uses the Training muscle names; pain uses plain body parts (wrist, lower back) for recurring problems and injuries. The point is looking back: "wrist pain 6 times since August, mostly after push days". The `body_log` table exists since October 19, 2026, and soreness is logged from the Training tab's body map, where it pushes back a muscle's recovery ([training-plan.md](training-plan.md#soreness)). Logging through chat and pain are still to build.

## Habits

Habits are rows, not code, so new ones are added by telling the chat "start tracking caffeine."

`habits`, one row per tracked habit:

| Column | Notes |
| --- | --- |
| `name` | "Nicotine". Unique per user. |
| `measure` | `intensity` (1–3), `count` (with a `unit`, e.g. drinks) or `minutes`. |
| `direction` | `limit` (less is better) or `build` (more is better). |
| `scale_guide` | For `intensity` habits: what light, moderate and heavy mean, so every log is rated the same way. Claude drafts it when the habit is added; the owner can change it. |
| `goal` | The day's target. Limit habits: the most that's OK (0 = none). Build habits: the least. |
| `band_orange`, `band_red` | Optional color bands, in the habit's measure: where a missed day turns orange and red. Both or neither; null uses the default steps below. |
| `cutoff` | Optional local time after which any use is a miss (Gaming: 20:00). |
| `cutoff_weeknights` | The cutoff applies Sunday–Thursday only. |
| `active` | Archived habits keep their history. |
| `description` | Optional: what counts, in his words. |
| `days` | Frequency: the weekdays it's tracked (0 Sunday–6 Saturday), null for every day. An unlogged day off is "off", not missed; a build habit done on a day off counts as met. |

Habits are edited on the Habits tab (Edit on each tracked habit) or through chat. Logs belong to the habit's id, so a rename or new goal keeps history. Each change to the goal, bands, cutoff, days or direction starts a new version of the rule that day (`habit_rules`), and every day is judged by the version it had (`habitOn`), so old days keep their colors. The measure can't change once a habit has logs. Stopped habits sit under "Stopped tracking" with Track again.

Starting set:

| Habit | Measure | Direction | Scale guide |
| --- | --- | --- | --- |
| Nicotine | intensity | limit | Goal: none. 1: one or two pouches. 2: several pouches, or a few vape hits. 3: vaping on and off all day, or cigarettes. |
| Weed | intensity | limit | Goal: none. 1: a small gummy (≤5 mg). 2: a standard edible (~10 mg) or a shared joint. 3: bong rips, several sessions, or a strong edible. |
| Alcohol | count (drinks) | limit | Goal: none. |
| Reading | minutes | build | Goal: 15 minutes. |
| Gaming (Xbox) | minutes | limit | No playing after 8 pm on weeknights (cutoff 20:00, weeknights only). |

`habit_logs`, one row per use (or per "none" for a day):

| Column | Notes |
| --- | --- |
| `habit_id`, `entry_date` | |
| `amount` | Intensity 1–3, drinks, or minutes. **0 means "didn't today"**, said explicitly. |
| `details` | His words: "1 Zyn 6mg on the golf course". |
| `started_at`, `ended_at` | Optional local times. Late use affects sleep more, and for Gaming they give how late he played. An `ended_at` earlier than `started_at` means after midnight; the log still belongs to the evening's date. |

A day's level per habit: the highest intensity (or the total drinks or minutes) that day, plus the number of uses. Habits with a cutoff also get the latest end time and the minutes past the cutoff ("played 2h, until 11:40 pm, 1h 40m after 8"). A day with no rows is unknown, not zero, so it never skews comparisons. The evening check-in asks about any active habit he hasn't mentioned that day, which is how the zeros get recorded.

## Goal met or missed

Each logged day is judged against the habit's goal (`habitOutcome` in `lib/habits.ts`) and colored in the Habits tab's grid: green when met, yellow, orange or red for a small, medium or big miss, gray when not logged.

- **Color bands**, when a habit has them, decide the color from the day's amount, so the owner tunes a habit in chat ("over an hour of gaming is bad, over 90 is really bad") or on the Habits tab without a code change. Limit habits are yellow past the goal, orange past `band_orange`, red past `band_red` (Gaming: goal 0, bands 60 and 90: 1–60 minutes yellow, 61–90 orange, over 90 red). Build habits are yellow under the goal, orange under `band_orange`, red under `band_red` (Reading: goal 20, bands 10 and 1). Bands must fit the goal (`bandsProblem`). Without bands:
- **Limit habits:** over the goal by 1, 2 or 3+ intensity steps or drinks; for minutes, up to 25%, 75% or more over.
- **Cutoff:** minutes past the cutoff, under 30, up to 90, or more. Needs start and end times; a weeknight use without them shows as "can't tell".
- **Build habits:** at least half the goal is a small miss, less is medium, an explicit zero is big.
- An explicit zero on a limit habit is a met goal.

## Chat tools

Same draft-then-Save flow as meals ([brain.md](brain.md)).

| Tool | Does |
| --- | --- |
| `draft_journal` | A journal entry with ratings and tags. |
| `draft_habits` | One card holding a day's habit logs, including the zeros. |
| `draft_habit` | Adds or changes a tracked habit, including its scale guide. |
| `list_habits` | Read-only: active habits with their scale guides; Claude reads it before rating a use. |
| `list_journal` | Read-only: entries and ratings in a date range. |
| `list_habit_logs` | Read-only: logs and daily levels in a date range. |

An evening check-in usually ends with two cards: the journal entry and the day's habits.

## Habits tab

Redesigned November 10, 2026 (mockup B of https://claude.ai/artifact/HwykbcB2QBdLCUVUxiKUdd, with streaks added; the owner couldn't see how he was doing and found logging clunky). From the top:

- **Log today** (`LogToday` in `app/habit-logger.tsx`): one row per habit with one-tap amounts on its own scale (intensity None, Light, Moderate, Heavy; counts None, 1, 2, 3; minutes None and a few steps around the goal). A tap sets the day (`setHabitDayAction`, replacing what the day had); tapping the picked one clears it. Times and details: today's square in the grid, or the chat.
- **The week grid** (`HabitGrid`): 7 days at a time, the latest first, earlier weeks with ‹ (12 weeks loaded), colored by outcome as before. Above it, habit-days met that week against the week before. Each habit shows its streak under its name (`habitStreaks` in `lib/habits.ts`): goal-met days in a row and the best over the last year; unlogged days, days off and days that can't be judged are skipped, not breaks. Green on the best yet, red at 0. Tapping a square still opens that day's logger.
- **Edit habits, Reminders, Journal**: one button each, opening the tracked-habits list, the Reminders card or the journal history. The check-in card left this tab (Today has it).

## On Today

- Journal entries and habit uses appear as timeline rows at the time they were saved; tapping a journal row shows the text.
- A small Check-in card: today's ratings, and which habits are logged, zero, or unknown.
- Trends that compare habits with sleep and recovery come later, once there are 3–4 weeks of data.

## Check-ins

A check-in is a short chat, not a form, and nothing is required. Started with no details ("Evening check-in", or from a reminder), Claude reads today's habit logs and workouts, then asks one friendly question covering what's missing: mood (morning: sleep), habits tracked today with no log, an unlabeled workout. From the answer it drafts the journal entry, the day's habits and any workout together. It may ask about mood once if still unclear, never about stress, energy or soreness, and may close with one line of pattern or streak.

## Reminders

iPhone web push to the Home Screen app (iOS 16.4+; it does not work in a Safari tab).

**Rows, not code.** `reminders` holds each reminder: kind, hour (local), days, optional message, on/off, snooze and today's dismissal. Kinds (`lib/reminder-rules.ts`):

| Kind | Says | Quiet when |
| --- | --- | --- |
| `checkin` | "How was today?" plus habits not logged | journaled and every habit tracked today logged |
| `journal` | "Take a minute to journal." | journaled |
| `habits` | "Not logged yet: …" | every habit tracked today logged |
| `habit` | "Log Reading for today?" (one per habit, set from the habit editor) | that habit logged |
| `custom` | its message | never |

Migrated October 12, 2026 to two rows reproducing the old behavior: "8 pm: Xbox off" (custom, Sun–Thu) and a check-in at 8 pm every day.

**Schedule.** Hobby cron runs each job once a day, so `vercel.json` has 24 jobs, one per UTC hour, all hitting `/api/cron/reminders`. Each run sends what's due in the current hour of `APP_TIME_ZONE`; Vercel fires anywhere in the hour. Everything due in one run goes out as a single notification. `reminder_sends` records each reminder's send per local day (kind = reminder id), so nothing fires twice.

**Snooze and dismiss.** Tapping a notification opens the chat with "Evening check-in" ready and a bar to Snooze 1 hr or mark Done for today. The Habits tab's Reminders card shows each reminder's status today with the same buttons, and edits reminders. A snooze fires on the first hourly run after it ends; a dismissal silences that reminder until tomorrow.

**Pieces.** Manifest (`app/manifest.ts`) and service worker (`public/sw.js`); the push switch per phone in the Reminders card; `push_subscriptions` (expired ones are deleted); VAPID keys in Vercel env vars sent with `web-push`; `/api/cron/reminders` guarded by `CRON_SECRET` (`?force=1` sends every enabled reminder now).

**Never annoying.** Nothing for things already logged, one notification per hour at most, no "you missed 3 days" messages.


### Messages from Claude (December 10, 2026)

Two reminder kinds whose text Claude writes when they're due (`lib/nudges.ts`), posted as the chat's next message and pushed (tapping opens `/chat`). Both are rows on the Habits tab like any reminder; their optional message is a note for Claude.

- **Wind down** (`winddown`): at its hour on its days (weeknights, 9 pm), 1-3 sentences on why winding down matters to them, from the profile, with today as the reason when they're run down (recovery, sleep, illness or injury, a hard day, the journal). Plain "Time to start winding down for bed." when Claude fails.
- **Check-ins** (`nudge`): up to 2 a day (the wind-down is the evening's) at random hours from the reminder's hour through 7 pm, at least 3 hours apart, picked from the date (`nudgeHours`) so every hourly run agrees; each send is recorded as `<id>@<hour>` and the message is stored with `kind` `checkin`. Claude picks one specific thing from the journal, chat, profile or body state to ask about, or answers SKIP. None while the owner is mid-chat (written in the last 30 minutes): the check-in waits and is retried each hour (`nudgeSlot`) until it goes out, the next one's hour comes, or 7 pm passes; a SKIP is final. (Until Dec 13, 2026 a 2-hour quiet window dropped the check-in instead, which lost most of them.) **They learn:** each sees the last 14 days of check-ins and the answer each got (`<past_check_ins>`) and leans toward what the owner opens up about; the chat turns answers into profile proposals (Now, Goals, and What works for how they want check-ins), which later check-ins start from. **Logs:** a check-in may mention logging only when the owner is well behind (no food logged late in the day, yesterday's habits unmarked past midday; `<logging>`), at most once a day.
- When one is due with other reminders, Claude's message leads the notification and the others fold in under it. The cron route ships the Claude binary for this. `npm run nudge -- [winddown|nudge] [--force]` prints one without sending.

## Schema

Added to `supabase/schema.sql` when built, idempotent like the rest:

```sql
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  entry_date date not null,
  kind text not null check (kind in ('morning', 'evening', 'other')),
  body text not null,
  mood smallint check (mood between 1 and 5),
  energy smallint check (energy between 1 and 5),
  stress smallint check (stress between 1 and 5),
  soreness smallint check (soreness between 1 and 5),
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  name text not null,
  measure text not null check (measure in ('intensity', 'count', 'minutes')),
  unit text,
  direction text not null check (direction in ('limit', 'build')),
  scale_guide text,
  cutoff time,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_name, name)
);

create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  habit_id uuid not null references public.habits (id),
  entry_date date not null,
  amount numeric not null check (amount >= 0),
  details text,
  started_at time,
  ended_at time,
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_name text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.reminder_sends (
  user_name text not null,
  local_date date not null,
  kind text not null,
  sent_at timestamptz not null default now(),
  primary key (user_name, local_date, kind)
);
```

Plus indexes on `(user_name, entry_date)` and row level security enabled, as for the other tables.

## Build order

1. Tables, habits seeded with the starting set, and the chat tools.
2. Today: timeline rows and the Check-in card.
3. Reminders: manifest, service worker, Enable button, cron route, VAPID keys in Vercel.

## Later

- Habit-vs-health comparisons on Today or their own tab, once there's enough data.
- The rolling stress signal from [mvp-plan.md](mvp-plan.md#ideas-for-later), from journal stress ratings and training load.
- A morning reminder, if the evening one works and he wants it.
