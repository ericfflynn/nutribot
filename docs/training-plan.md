# Training data plan

Status: in production since October 10, 2026: session-level logging through chat ([brain.md](brain.md)) and the Training tab (`app/training/page.tsx`). Per-exercise sets are deferred.

Design: the "Training tab" artboard in the Today redesign mockup, https://claude.ai/artifact/EhsjJ6o5xx4eXhnrBV1xaG (private to the owner). Build the tab to match it, with the changes below.

## Goal

Know which muscle groups were trained, when, and how hard, so the Training tab (and the assistant) can say what's been missed: "back and biceps haven't been trained in 11 days."

Fitbit already records each workout's time, type, heart rate, calories and strain (`health_workouts` view), but nothing about what was trained. Logging is deliberately light: "chest and tris, hard" in chat. Claude turns that into muscle groups and an RPE, and the app links it to the Fitbit workout.

## `workout_sessions`

One row per logged workout, whether Fitbit saw it or not. Definition in `supabase/schema.sql`.

| Column | Notes |
| --- | --- |
| `entry_date` | Local calendar date. |
| `name` | "Chest + Triceps". |
| `workout_type` | `strength`, `run`, `walk`, `ride`, `sport`, `pilates`, `yoga`, `class` (spin, aerobics, other classes), `other`. Pilates and yoga became their own types on October 12, 2026; earlier ones stay `class`. |
| `muscle_groups` | Group names and specific muscles, from the list below. |
| `rpe` | Overall effort, 1–10, from words ("hard" is 8) or a number. |
| `muscle_intensity` | JSONB, `{"Chest": "light"}`: intensity for names in `muscle_groups` that differ from the RPE. Added October 17, 2026; older sessions are `{}`. |
| `duration_min` | Only for untracked workouts; tracked ones use Fitbit's duration. |
| `match_status` | `linked`, `pending` (waiting for the watch to sync) or `untracked` (watch not worn). |
| `health_record_key` | The linked `health_workouts.id`. Unique per user. |
| `linked_by` | `auto` (the matcher) or `user` (picked in the card or named in chat). |
| `time_hint_start`, `time_hint_end` | Local window from "this morning", used when matching later. |
| `tuned_estimate` | The owner's own `strain` and `zones` for an untracked workout; null uses the estimate. |
| `raw_text`, `notes` | What was written, and an optional note. |

Matching rules are in [brain.md](brain.md#matching-workouts-to-fitbit).

### Zone minutes for untracked workouts

A workout logged without the watch (`untracked`) gets an estimate of its heart rate zone minutes (`lib/health/zone-estimate.ts`, December 13, 2026): the owner's watch workouts of the same type at RPE within 1 give minutes per zone per minute, times the stated or usual length. Estimates count in the week's zone totals and goals on Today and Training, the call, the recap and the chat's `get_health`; the Training zone card says when a total includes them. They are worked out when read, never stored, from the watch workouts up to the workout's own day (the 180 days before it), so every screen gives the same estimate. The owner can set their own strain and zone minutes on the chat's workout card (or by telling the chat): those are stored in `tuned_estimate` and count instead, wherever the estimate would (`lib/health/tuned.ts`, December 30, 2026). All four zones are kept once one is changed; strain follows the zones until it's set itself; both stay through later edits until "Use estimate". Since December 30, 2026 they also count in the day's strain ([scores.md](scores.md)). Calories burned are estimated the same way (calories per minute of the matching workouts, times the length; `estimateZones`) and raise the day's calorie target and macro grams on Today, in the body state's fuel and in the chat's `get_goals`, less resting burn like a watch workout's. They don't move when the owner sets their own strain or zones. bpm, distance and steps aren't estimated. More in [body-state.md](body-state.md).

**When the watch did record it** (December 30, 2026, `sameWorkoutQuestions` in `lib/workouts.ts`): an unlabeled recording that fits a no-watch workout (its type, the time the owner gave, started before it was logged) counts alone, and the estimate waits. The workout's row on Training asks **Same workout?** Yes links them and the watch is the source: its strain and zones, and the owner's own numbers go. No counts both, and isn't asked again (`linked_by` is `user` on an `untracked` session, kept through edits). A workout just waiting for the watch (`pending`) never gets an estimate.

## Muscle groups

Picked group first, then specific muscles (`MUSCLES` in `lib/workouts.ts`):

| Group | Muscles |
| --- | --- |
| Chest | (one muscle, not split) |
| Back | Lats, Upper Back (rhomboids, mid back), Traps, Lower Back |
| Shoulders | Front Delts, Side Delts, Rear Delts |
| Arms | Biceps, Triceps, Forearms |
| Legs | Quads, Hamstrings, Glutes, Calves |
| Groin & Hips | Groin (adductors), Hips (hip flexors and rotators) |
| Core | Upper Abs, Lower Abs, Obliques |
| Cardio | |
| Mobility | |

`muscle_groups` stores a mix: a group name means the whole group (or unspecified), a muscle name means just that muscle, and a group is never stored alongside its own muscles (`normalizeMuscles`). Sessions logged before October 12, 2026 used Chest, Back, Shoulders, Biceps, Triceps, Legs, Abs and Cardio as groups; each of those is still a valid group or muscle, so old sessions read correctly with no data change. Core was Abs and Obliques until October 17, 2026; "Abs" in older sessions is a legacy name that counts for both Upper Abs and Lower Abs (`LEGACY_MUSCLES`). On the same day Chest stopped being split (Upper/Mid/Lower Chest now count as Chest). Traps moved from Shoulders to Back on October 17 and became their own Back muscle, apart from Upper Back, on October 19, 2026 (no stored session used Traps, so nothing needed migrating); Pull day includes them. Legacy names stay valid in stored sessions; the editor opens them as their current names, and the chat only uses current ones. Runs, rides and walks are Cardio; pilates is Core unless more is said; yoga and stretching are Mobility.

**Groin & Hips** (December 30, 2026) is its own group, so a session logged as Legs doesn't count for it. Its target is 1 point a week (any hit, a stretch included; `targetOf`), every pilates session counts for it, and it never makes a workout strength or gets picked as a day or accessory by the rules; the call sees it when it's short.

In the editor, tapping a group selects the whole group and shows its muscles; picking muscles narrows it, and unpicking the last one goes back to the whole group.

## Intensity, recovery and weekly volume

Each trained group or muscle is **light** (mostly stretching and light movement), **medium** (solid working sets) or **hard** (heavy or to failure). A name in `muscle_intensity` uses its own; otherwise its group's; otherwise the session RPE's (1–3 light, 4–6 medium, 7–10 hard, none medium). So "light chest and heavy tris" is one session, and extra moves worked into a workout ("light pushups after mobility") are just more muscles on it, not a separate tag. Stretching or mobility done inside a workout goes on that workout as Mobility rather than a session of its own.

| Intensity | Recovery | Volume points |
| --- | --- | --- |
| Light | 1 day (slight, fresh the next day) | 1 |
| Medium | 2 days (sore, fading) | 2 |
| Hard | 4 days (very sore, fading) | 3 |

Weekly target: 4 points per muscle each calendar week, Monday to Sunday (since November 1, 2026; a rolling 7 days before). Readiness stays rolling: soreness, days to recovered and the hard-day rule don't reset on Monday, so a muscle hit hard on Sunday is a new week's 0 points on Monday but still recovering, and Next up leaves it out (`weekStartOf`, `hitsOf`). The target: a hard and a light session, or two medium. **Getting every muscle to 4 is the tab's main goal**; everything else supports it. A session logged as a whole group counts for each of its muscles. `INTENSITY_RULES` and `WEEKLY_TARGET_POINTS` in `lib/workouts.ts`; `loadOf` gives a muscle's points and days until recovered, `bucketOf` puts it in **due** (short and ready), **recovering** (short, not ready) or **covered** (4 or more), and `weekStatus` sorts every strength muscle that way.

## Soreness

Reworked October 25, 2026 (`sorenessOf`, `SORENESS_LEVELS` in `lib/workouts.ts`). Recovery is one **soreness level per muscle**: 0 Fresh, 1 Slight, 2 Sore, 3 Very sore. Workouts set it (light 1, medium 2, hard 3, never lowering it) and it fades `SORENESS_FADE_PER_DAY` (0.75) a day, so very sore is fresh again in 4 days, sore in 2, slight in 1. Halves round down (`sorenessStep`).

The owner can set any muscle's level from the body map (`body_log`, kind `sore`, `level`; one per muscle per day). His level replaces the computed one that day (on a day he also trained the muscle, the higher of the two wins, so "sore this morning" plus a hard session is very sore), holds through the next (soreness peaks the day after) and then fades. It wins both ways: still sore after 5 days holds a muscle back, and "fresh" the day after a hard session makes it ready. "Use workouts instead" deletes that day's level. Any soreness keeps a muscle out of Next up until it's fresh (light blood-flow only if its day comes up); until October 27, 2026 slight still allowed medium work, which left a muscle he'd marked sore in the suggestion. Soreness never changes weekly points.

Until October 25, 2026 soreness was a mild/bad report that only delayed readiness (mild 1 day, bad 3) and recovery was a separate timer (hard 5 days); the owner wanted his input to take precedence and one rating that workouts set and he adjusts. `body_log` also has kind `pain` with plain body parts and a mild/bad `severity`, from the body log plan in [journal-habits-plan.md](journal-habits-plan.md#planned-body-log-for-soreness-and-pain-agreed-october-17-2026-not-built); nothing writes pain yet, and the chat can't set soreness yet (map only).

## What the Training tab reads

From the top (November 22, 2026): the **split tiles**, always first; a **swipe gallery** of **Heart-rate zones** (shown first) and **Body map**, one at a time with labels above and dots below, the gallery as tall as the card showing (`app/swipe-gallery.tsx`); then **Missing this week** and the **timeline** (Last 7 days, which replaced the calendar-week Workouts list). **Next up** was removed from Training the same day (the owner: "screw the plan"); the daily call still shows on Today's check-in. From November 13 (https://claude.ai/artifact/3FZGayqyayLU6Yu3ntEn2e): Next up, Heart-rate zones, Body map, Week by week, then Workouts (last 14 days). Before that (October 27): Body map, Next up, Last 7 days, Unlabeled, Week by week, Recent workouts by week.

- **Body map** (`app/body-map.tsx`): front and back figures drawn from [MuscleMap](https://github.com/melihcolpan/MuscleMap)'s male artwork (MIT, notice kept in `app/body-map-paths.ts`). Each tracked muscle is tinted by its soreness, grey when fresh to deep red when very sore (`fatigueLevel`: level over 3). The rest of the body stays grey. Our muscles map onto its regions: rhomboids and rotator cuff are Upper Back, its "upper back" region is Lats, the trapezius pieces are Traps, its outer deltoid is Side Delts, and Obliques run up the ribs (its grey serratus copy of those shapes, drawn over them, was removed October 27, 2026). Tapping a muscle shows its points out of 4 and its bucket, how long until it's ready, the sessions that counted (with their intensity and points), and **Feels: Fresh / Slight / Sore / Very sore** set to the current level, to change it. A first schematic version with traffic-light colors per bucket was dropped as cheap-looking; red reads as sore, so color shows soreness and the 4-point target lives in the tap panel and the week grid.
- **Split tiles:** a card at the top of the tab (at the bottom of Next up until November 22, 2026), a tile per target for this calendar week's sessions (Monday through today) against `SPLIT_TARGETS`: Strength x/4, Core x/3 (since November 10, 2026), Cardio x/2, Mobility x/2, the count in red while short. Sport is counted (`splitOf`) but has no target or tile, and doesn't count as cardio. A workout counts for every kind it includes, so stretching logged on a strength session is also a mobility session. Kinds come from logged sessions and watch workouts (auto-detected walks left out). Mobility is a category, not a type: the muscles can override the type (`activityCategoriesOf`). A session whose only muscle is Mobility is mobility whatever its type, only Cardio is cardio, and an "other" session with strength muscles is strength. Since November 10, 2026 abs alone (Upper Abs, Lower Abs, Obliques, with or without cardio) is a core session, not strength (the owner counts it as core); a lift that includes abs is still strength first, and since November 22, 2026 also counts as a core session (the owner's "Back + Core + Cardio" didn't move Core; feedback 55fdcb39). Core inside a sport (golf's obliques) doesn't count. Core has a tile, target 3 a week (the owner, November 10, 2026), and a core-only session doesn't move Next up to tomorrow. Since December 2, 2026 a logged workout can carry its own split tags (`counts_as`: strength, cardio, core, mobility), set in the workout editor's **Counts as** chips or by the chat; tags replace the kinds from type and muscles (`kindsOf`), and a sport stays a sport. Without tags nothing changes. They're stored only when they differ from those defaults (`cleanTags`), so an untagged workout keeps following its type and muscles. Muscle points never depend on tags: push-ups in an aerobics class earn Chest points whether or not the class counts as strength. Cardio, mobility and sport were rows of the grid until October 19, 2026. Picked from four mockups (a text line, tiles, grey rings, pills) after charts of the mix (a colored bar, grey minute bars, a grey pie, per-week pip rows) showed the mix but not whether it was a good one.
- **Heart-rate zones** (November 10, 2026; mockup C1 of https://claude.ai/artifact/6PidsVehLUnoXyuHDydcA4, `app/zone-ladder.tsx`; made concise November 13, 2026): a card under Next up, one line per zone from peak down to light in a warm ramp that heats up going up (sand, orange, burnt orange, deep red, each darker so the order reads in grey). Each line: the zone's dot and name, this calendar week's watch-workout minutes as a bar to its goal (the owner's own since November 22, 2026: "Edit goals" on the card or `draft_zone_goals` in chat, stored in `user_macro_goals` and read with `zoneGoalsOf`; the defaults in `ZONE_GOALS`, `lib/health/zone-core.ts`, are moderate 150, vigorous 75 and peak 10, the low ends of WHO's ranges, set November 10 when the owner found 300, 150 and 25 too high; light none), minutes over goal ("68/150"), and on pace / "N behind" (red) / done. Tapping a zone shows its bpm range and the usual week (the average over the 4 full weeks before). Until November 13 every zone showed its bpm bounds on a strip, a tick at the average and a note line; the owner wanted it more concise, with ranges only on tap. The first use of color on Training beyond red for short or sore, at the owner's request; a single ramp, not a categorical palette.
- **Next up** (removed from Training November 22, 2026; was `app/next-up.tsx`, option A of https://claude.ai/artifact/3FZGayqyayLU6Yu3ntEn2e, November 13, 2026): for today, or tomorrow once a lift is logged today or after 7 pm. The headline (Claude's call for today, else the rules' pick from `suggestNext`, see Planning below), the work as pills by intensity (Hard dark, Medium grey, Light outlined, then **Flush** for sore muscles as light blood-flow only and **Finish** for the accessory). A change the chat made today, or what held a rules pick back from hard, stays visible as a short line. The call's coach note, its plan for each open injury and its reasons, or the rules' illness, readiness and ailment notes and alternatives, sit in the **Why this plan** dropdown. The days today's call planned through Sunday list under the pills. The split tiles close the card. Arrows at the top page back through the last 7 days' calls (from `daily_calls`, each with what was done that day under **Did**) and ahead through the planned days, each shown like a call (headline, pills, its reason in the dropdown; each morning's call plans again). After 7 pm Next up is tomorrow: the day today's call planned for it, or the rules' pick when there's no plan. Fresh and Out chip rows and **After that** were dropped as too wordy (the body map shows what's sore); before that: mockup E of https://claude.ai/artifact/1skCafFkeuCmawyAqJtCYV (October 25), and until October 25 one pick for today (`recommendNext`).
- **Due list:** removed October 31, 2026 at the owner's request: it was always long, and Next up right under the map already says what's due, more concisely. Points show in the tap panel and the week grid. Progress bars were tried and dropped earlier: on a rolling week they rarely look full.
- **Last 7 days**, the timeline (November 22, 2026): one row per day from today back 6 days whatever the calendar week, each workout's title and the points it added ("Quads +3"), or Rest; an unlabeled watch workout has a **Label** tag. Tapping a workout opens its card in place: time, type, minutes, average HR and RPE, the zone bar, Label or Chat, merge controls and the editor. **Earlier** adds 7 days (`?days=N`, up to 56, back to the first logged session). For planning the days ahead: the calendar-week list started over each Monday and the owner couldn't see what they'd done the last few days. It replaced Workouts the same day; the type filter went with it.
- **Missing this week** (November 22, 2026; option D of https://claude.ai/artifact/7LTZKBwHuVEp1V9i6LmMSJ): its own card under the gallery, a pill per muscle under 3 points this calendar week, fewest first, with the points still needed to reach 3; red when not worked at all. A muscle at 3 or more drops off (the owner: 3 is a hit, 4 the goal). It replaced **Week by week**, the shaded grid of groups and muscles by day (October 19 to November 22, 2026), which the owner found hard to read as a heat map.
- **Workouts** (until November 22, 2026, when the timeline replaced it): one calendar week by day with "‹ Earlier" and "Later ›", a type filter, and full cards. From November 13 it showed the last 14 days with muscles by intensity.
- **Unlabeled workouts:** a watch workout with no session (except walks) has **Label** on its card in the timeline (optional muscles with intensity, and RPE, saved straight away; the type is what the watch recorded, and the muscles decide whether it counts as strength, mobility or both) or **Chat** (opens chat with a sentence to finish). Until November 13, 2026 a separate Unlabeled card also asked about the last 7 days' WEIGHTLIFTING, WEIGHTS, CORE_TRAINING and AEROBIC_WORKOUT ones. **Ignore** sets one aside (an accidental 1-minute recording): it's saved in `workout_ignores` and left out of matching, Workouts, Activity, the Today timeline and chat's unlabeled list. Day strain still counts it. "N ignored · Show" under the timeline lists them with **Restore**.

## Planning

Added October 25, 2026 (`suggestNext` in `lib/workouts.ts`). It suggests what to train next the way the owner decides: what's out (sore), what's fresh and due, then the day that fits, with alternatives. There are no dates ahead: a missed day leaves the same suggestion up. The goal is every muscle hit every week and none overworked.

- **Due:** fresh (no soreness at all), and `DUE_AFTER_DAYS` (4) or more since its last medium or hard work (light work isn't a hit).
- **The pick:** the day type whose due muscles are most overdue (each muscle's days past 4, capped at 14; at least 2 due): Push (Chest, Front and Side Delts, Triceps), Pull (Lats, Upper Back, Traps, Rear Delts, Biceps, Forearms), Legs (Quads, Hamstrings, Glutes, Calves, Lower Back), Arms (Biceps, Triceps, Forearms) or Shoulders (Front, Side and Rear Delts, Traps). It isn't a strict split: whatever was logged moves each muscle's last hit. Core is added when 2 or more core muscles are due. Nothing due: rest or active recovery.
- **Intensity per muscle:** hard, medium if it already had a hard day in the last 7, lower if a rule says so.
- **Blood-flow:** the day's muscles with any soreness, light only. **Accessory:** up to 2 due muscles outside the day, longest waiting first.
- **Illness** ([illness.md](illness.md)): sick or very sick is rest, mild is light only, nothing hard for 2 days after or while the watch flags possible illness.
- **Alternatives:** the next two day types. **After that:** push, pull and legs (minus the pick) in the order they'll next have 2 due muscles as soreness fades.

A first version the same day planned five dated days ahead by searching every order of push, pull and legs with points, caps and a session cost; the owner found it hard to follow, so this replaced it.

**Rules** (`TrainingRule`, `DEFAULT_RULES`) can only lower intensity or leave muscles out. They're data, not code, so they can move to a `training_rules` table and be added from chat; new kinds of rule are code. Intensity per muscle comes from logged sessions the usual way, so "rear delts hard" counts.

| Kind | Rule | Default |
| --- | --- | --- |
| `after_hard` | After a hard day on any of these muscles, the next day's work on any of them is at most `maxNext`. | Shoulder joint: Chest, Front/Side/Rear Delts, Triceps, Lats, Upper Back; next day medium. |
| `hard_streak` | At most `maxDays` hard strength days in a row; the next is medium. | 2 |
| `not_after` | The day after any work on `after`, the `skip` muscles aren't trained at all: Next up moves them from Fresh to Out, tagged ("Lats · after forearms"). | Added October 27, 2026: after Forearms or after Biceps, skip Lats, Upper Back, Traps; after Triceps, skip Chest. |

Planned next: a week plan (7 days from today, tap a day to lock in a day type or Cardio / Yoga / Pilates / Golf / Rest, grey suggestions for open days worked out from the locked ones and soreness, warnings on clashes, a missed locked day sliding the rest forward; needs a small table for locked days); tapping an alternative to make it the pick; exercises mapped to primary and secondary muscles; soreness and pain from chat; rules from chat with a Rules list.

## Later: per-exercise sets

If set-level detail becomes worth typing, add an `exercises` catalog (name, aliases, primary and secondary muscles, equipment) and `workout_sets` (session, exercise, reps, weight, duration, RPE, warm-up flag), and restore "hard sets per muscle group". Sessions stay as they are; sets hang off them.

## Open questions

- Whether unlabeled Fitbit walks and golf should count as Cardio. They don't for now.
