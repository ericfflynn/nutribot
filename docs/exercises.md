# Exercises, top sets and goals

Added November 28, 2026 (feedback e51dc70b, 33450487). Code: `lib/exercises-core.ts` (pure), `lib/exercises.ts` (storage, chat tools). Tables in `supabase/schema.sql`.

## The model

**Exercises** (`exercises`) are the source of truth for lifts and holds, one row per exercise (Back Squat, Dead Hang). The list starts empty and grows as exercises come up in chat.

| Field | |
| --- | --- |
| `name` | plain title case, unique among active exercises |
| `aliases` | other names the owner uses ("squat"), and names merged into it |
| `measure` | `weight_reps`, `reps` (bodyweight) or `hold` (timed) |
| `primary_muscles`, `secondary_muscles` | by the body map's names (`TRACKED_MUSCLES`), so an exercise links to the map |
| `notes` | optional |
| `status`, `merged_into` | `archived` for one deleted with history, or merged into another |

**Top sets** (`top_sets`): the notable sets the owner mentions, one exercise each: date, weight, reps per set, how many sets, or a hold's seconds, and a note. Not every set of a workout.

**Goals** (`exercise_goals`): a target for one exercise in its measure (Back Squat 300 lb × 1, Dead Hang 3 × 30 s). Reached is worked out from its top sets; `dropped` is the owner's call. Weight goals stay memories ([memory.md](memory.md)).

Muscle points for the week still come from logged workout sessions, not top sets, so nothing is counted twice (the owner's choice).

## The chat manages it

Every change is a card saved on Save ([brain.md](brain.md)):

- `list_exercises`: the list with ids, aliases, muscles, best set, estimated max, goals with progress and top sets.
- `draft_exercise`: **create**, **update** (the whole exercise; the measure can't change once it has top sets), **merge** (same measure only: top sets and goals move over, the merged name becomes an alias, the old row is archived with `merged_into`), **delete** (archived when it has history, removed otherwise).
- `draft_top_set`: a new top set, or a fix or removal of a saved one (`edits`, `remove`). For an exercise that isn't listed, `new_exercise` creates it when the card is saved; two cards for the same new exercise end up on one row.
- `draft_exercise_goal`: a new goal, or a change or drop (`goal_id`).

Claude matches what the owner says to the list by name or alias before logging, and asks only when it's truly unclear.

## PRs and progress

Worked out by code (`prsOf`, `goalProgress`, `bestOf`):

- **Most weight for N reps:** heavier than any earlier set with at least N reps.
- **Estimated max:** Epley, weight × (1 + reps / 30), only for 1-10 reps.
- **Longest hold:** longer than any earlier hold with at least as many sets. **Most reps:** for bodyweight.
- A goal is reached when a top set has at least its weight, reps and sets (or its seconds at its sets) (`meetsGoal`); otherwise its progress is the closest set, by estimated max for weighted goals. An estimated max never reaches a goal.
- **Goal history (December 10, 2026):** a goal is `active`, `reached`, `replaced` or `dropped`, with `resolved_at` the day it closed. Saving a top set (chat or form) marks any goal it meets reached (`closeReachedGoals`); changing a goal closes the old one as replaced and starts a new row, so every target is kept. The chat's `draft_top_set` result names the goals a set `reaches`.

The first top set of an exercise isn't a PR.

## Training

The **Lifts & goals** card, at the bottom of Training (under Last 7 days): each exercise with a top set or a goal, latest logged first, with its main muscles, its max (heaviest set) with the estimated max beside it when higher, and each active goal's progress. Tapping a lift opens its page.

**The lift page** (`/training/lifts/[id]`, December 10, 2026, mocked on the "Lift page" design canvas): the estimated max (or best hold or reps) against the goal, both on the same scale, each with the set it comes from ("247, 190 × 9 vs 263, 225 × 5") and a progress bar; a chart with a dot per session (its best top set's score, `sessionScores`) joined by a thin line, and the active goal as one dashed line; the last 5 top sets (all with "Show all"), each tap-to-edit or delete; and every goal with its dates and how it ended. **Log top set** and **Set a goal / Edit goal** open forms (`app/lift-ui.tsx`, server actions `saveTopSetAction`, `deleteTopSetAction`, `saveLiftGoalAction`): every record has a manual way in, not only the chat. Top sets are heavy attempts chasing a number, not every set. **Add lift** at the bottom of the card creates an exercise by hand (name, how it's measured, main and other muscles; `createLiftAction`) and opens its page; the card lists every exercise, so a new one shows before its first set.

## Later

- Tapping a muscle on the body map lists its exercises and bests.
- Full set tracking: `workout_sets` hanging off workout sessions, each pointing at an exercise ([training-plan.md](training-plan.md#later-per-exercise-sets)); exercises, top sets and goals stay as they are.
- The morning call planning toward exercise goals.
