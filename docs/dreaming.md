# Dreaming and the Memory page (plan)

Status: **retired** (December 4, 2026): the profile replaced memories ([chat-redesign-plan.md](chat-redesign-plan.md)). Kept for history. **plan** (November 28, 2026), **partly superseded** by [chat-redesign-plan.md](chat-redesign-plan.md) (December 4, 2026): inferred changes are proposed for the owner's approval rather than applied with Undo, and About you becomes the owner's profile. the Memory page is built (without Overnight and About you, which come with dreaming). Feedback a6c03a58. Builds on [memory.md](memory.md) (v2). To be built once exercises ([exercises.md](exercises.md)) have settled in real use.

## Why

Memories depend on Claude deciding, in the middle of a conversation, that something is worth saving. It mostly doesn't: after months of daily logging there are 8 active memories. Meanwhile the journal, habits, workouts and chats hold a lot about the owner that no single conversation sees: what keeps coming up, what's changed, what's over.

Dreaming is a nightly pass that reads all of it and keeps memory current, the way sleep consolidates the day. The owner's view: memory should be built on a process like this, not only on what's saved in chat. And they need a place in the app to see what it knows.

## Goals

- **Hands off.** It runs every night and acts on its own; nothing waits on the owner. Claude uses judgment, not a rulebook.
- **What the owner says is theirs.** Facts and anything else they tell it accumulate and are never changed by dreaming. Only the owner changes them: an explicit instruction in chat, or an edit on the Memory page.
- **Wrong is cheap.** Every change dreaming makes is explained, visible and undoable in one tap.
- **Learns from correction.** What the owner undoes or fixes shapes the next night.

## The Memory page

The owner can see everything the app remembers, and what changed. Reached from Today's title bar (or Profile), not a new tab.

- **Overnight**, at the top when there's something: last night's changes, each one line with its reason ("Merged two notes about Zyn into one", "Learned: rough sleep follows late gaming, 5 of the last 6 times") and **Undo**. It goes away after a day, or once seen.
- **About you:** the short profile (below), read-only, with when it was last rewritten.
- **Memories by kind:** goals, situations, preferences, patterns, facts. Each shows its words, its areas, where it came from (**you told me**, **from chat**, **dreamed**), its dates, and for dreamed ones what it noticed and when. Owner memories (told in chat, or entered or edited here) carry a small lock: dreaming never changes them.
- **Add** a memory from the page (most often a fact about themselves), and tap any memory to edit its words, change the kind, resolve or forget it. What's entered or edited here is the owner's.
- **Resolved and forgotten**, collapsed at the bottom: nothing is ever deleted.

This replaces the decision that memories live in chat only ([decisions.md](decisions.md)).

## How a night works

A cron job (`/api/cron/dream`, once a day around 3 AM local; Hobby allows one run a day per job) runs one Claude pass per user:

1. **Read:** all live memories; the last 7 days of journal, habit logs, meals (daily totals), workouts and top sets, body states, and chat messages; the last 30 days of what the owner undid or edited (the corrections).
2. **Decide:** Claude proposes changes through tools, each with a reason and the dates it rests on.
3. **Check:** code enforces the rules below; anything that breaks one is refused, and Claude is told why.
4. **Apply and log:** accepted changes are applied and written to `memory_changes`, which the Overnight section and Undo read.

Cost is one Claude run a night on the owner's subscription.

## What it does

Claude decides, using judgment rather than thresholds. The kinds of change:

- **Tidy:** merge duplicates; fade a situation that's over; mark a goal reached when the data says so (a weight goal hit, an exercise goal's top set logged).
- **Learn:** a new fact, pattern, situation or goal it sees in the data or the chats; rewording a dreamed memory that's out of date. Each says what it noticed and when, so the owner can judge it on the page.
- **Ask:** when it's unsure, or something would contradict what the owner said, it can ask instead of saving: the morning check-in's one question ("Work stress seems to peak mid-week. Sound right?"). The answer, in chat, is what gets saved. At most one a day.

All applied changes show in Overnight with Undo.

## What it may change, by kind

Forgetting matters over time, but not for everything (the owner, November 28, 2026). Facts, goals and preferences accumulate; patterns and situations come and go.

| Kind | Example | Dreaming may |
| --- | --- | --- |
| fact | "Bella is their partner" | Add new ones. Never change or forget one. |
| goal | "Get lean", Back Squat 300 × 1 | Add one, and mark one reached when the data shows it. Never drop one: only the owner does. |
| preference | "No pull after heavy chest" | Nothing. When the owner seems to have changed, it asks. |
| pattern | "Sleeps badly after late gaming" | Add, update, and retire one the data no longer supports. |
| situation | "A stressful launch at work" | Add, update, and let one fade once it's over. |

**And owner memories are locked, whatever their kind.** A memory is the owner's when they told it in chat (`told`, including "remember …" and any fact they state about themselves) or entered or edited it on the Memory page. Dreaming can read them, build on them and ask about a conflict, but not change them. Only the owner does: an explicit instruction in chat ("forget that I…", "change my goal to…") or the Memory page.

Code enforces this table and the lock; everything else is Claude's judgment. Nothing dreaming does is destructive: it resolves or forgets rather than deletes, and every change is kept in `memory_changes` for Undo. An undone change is shown to later nights so it isn't proposed again.

## About you

A short profile, 150-250 words, rewritten each night from the memories and the week: who they are, what they're working toward, what's going on now, how they like to be talked to. The chat and the morning call start from it, ahead of `<recent_days>`. Kept with its history (`memory_profiles`), so a bad rewrite can be rolled back.

## Schema (sketch)

```sql
-- What dreaming (and the page) changed, for Overnight and Undo.
create table if not exists public.memory_changes (
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  run_date date not null,                 -- the night it ran
  source text not null,                   -- 'dream' or 'page'
  action text not null,                   -- 'create', 'update', 'merge', 'resolve', 'fade', 'reach'
  memory_id uuid references public.chat_memories (id),
  merged_ids uuid[] not null default '{}',
  before jsonb,                           -- the memory before, for Undo
  after jsonb,
  reason text not null,
  evidence text,                          -- what it noticed and when, in words
  status text not null default 'applied' check (status in ('applied', 'undone')),
  created_at timestamptz not null default now()
);

-- The nightly profile, newest wins.
create table if not exists public.memory_profiles (
  id uuid primary key default gen_random_uuid(),
  user_name text not null,
  run_date date not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- Where each memory came from. 'told' and 'page' are the owner's: dreaming
-- never changes them.
alter table public.chat_memories add column if not exists origin text not null default 'chat'
  check (origin in ('chat', 'told', 'dream', 'page'));
```

## Build order

1. **Memory page** (read, edit, resolve, forget) and `origin`. Useful on its own, and it's how the owner will watch dreaming.
2. **Dreaming,** with `memory_changes`, Overnight and Undo. Run it by hand for a few nights first (`npm run dream`, dry by default) and compare with what the owner expects, then on the nightly cron.
3. **Ask** in the morning check-in.
4. **About you** profile in the chat and the call.

## Open questions

- Does Overnight show on Today (a line in the check-in) or only on the Memory page?
- Should dreaming read every chat message, or only the owner's?
- How far back the first run reads: the whole history once (to catch up on months of data), then a week each night?
