# Decisions

Product and design decisions, newest first. One entry per decision: what was decided, why, and what it replaced or ruled out. Add an entry whenever the owner settles something that future work should follow; link the doc that holds the detail. Data shapes live in their specs ([body-state.md](body-state.md) keeps the body state's schema versions); this log says why they are what they are.

## 2026-12-30

### Workouts without the watch count everywhere a watch workout does
- **Decided:** a no-watch workout also raises the day's calorie target and macro grams, with calories estimated from similar watch workouts like its zones and strain ([training-plan.md](training-plan.md#zone-minutes-for-untracked-workouts)). The chat's workout lookup and counts include it.
- **Why:** the owner's calorie target didn't move after a no-watch lift, though its strain and zones counted.
- **Instead of:** estimating zones and strain only.

### Trends: zoom out on key metrics, in color tiles
- **Decided:** a Day / Trends switch on Today opens `/trends`: a color tile each for protein, sleep, recovery, strain, HRV, resting HR and weight, and one for zone minutes split into Light, Moderate, Vigorous and Peak, over 1, 3 or 6 months. Tapping one fills the top of the screen with its color and a chart: tap it to read a week (it stays until tapped again), with dates always under it. Each point is the 7 days ending on it (`lib/trends.ts`). Protein's goal line moves with each week's workouts, as Today's goal does. Zones are bars per calendar week against the weekly goal, one zone at a time, so they match Training. An opened metric has the screen to itself: no other tiles under it.
- **Why:** the owner wants to zoom out and see how key metrics move over time, and found the plain white-card versions bland.
- **Instead of:** a weekly view on Today, a list with small charts, longer ranges inside Today's cards, every metric on one dark timeline, one total for the zones ("total zone mins doesnt make sense"), or rolling zone lines.

### A recording that fits a no-watch workout: ask, then the watch wins
- **Decided:** the app asks "Same workout?" before linking them, and counts only the recording until it's answered. When they match, the watch is the source, over the estimate and the owner's own numbers. A workout waiting for the watch counts nothing and shows no estimate; most workouts have the watch, and the owner says when one didn't ([training-plan.md](training-plan.md#zone-minutes-for-untracked-workouts)).
- **Why:** the estimate and the recording would both count.
- **Instead of:** linking by itself; keeping the owner's edited numbers.

### The chat inspects the app instead of being told what it can do
- **Decided:** a map of screens, controls and actions is read from the code on every build, and the chat can read the source; it must look before it says no or drafts a feature request ([brain.md](brain.md#looking-before-saying-no)).
- **Why:** the chat said it couldn't estimate zones for a workout without the watch while the app was doing it.
- **Instead of:** a list of features in the prompt (kept by hand, goes stale), or descriptions written by a model (can be wrong).

### Workouts without the watch count in strain, with numbers the owner can set
- **Decided:** a workout without the watch counts in the day's strain as well as the zones, estimated from similar watch workouts. Strain and each zone's minutes can be edited on the chat's workout card; the owner's numbers replace the estimate everywhere and stay through later edits ([training-plan.md](training-plan.md#zone-minutes-for-untracked-workouts)).
- **Why:** a lift with the watch at home left the day's strain near 0, and the owner wants to tune it by how it felt.
- **Instead of:** counting estimates in the zones only.

## 2026-12-25

### Goals keep their history
- **Decided:** every change to the goals (calories, macros, water, limits, zone goals) keeps a dated copy in `user_goal_history`, written by a database trigger so the app and the chat both count; past days read the goals in effect then (`getUserGoals` with a date). History before Dec 25, 2026 was already overwritten.
- **Why:** the owner doesn't want history overwritten and wants actual against goal over time.
- **Instead of:** a versioned table every write goes through (more code for the same result).

### The morning call is made when the app opens, and pull to refresh
- **Decided:** opening the app syncs and makes the morning call, with "Making today's call" in the title bar. No sleep yet means Fitbit hasn't synced: Today says so and asks for a pull to refresh, and the pull makes the call either way (no sleep then means the watch wasn't worn). Pull down from the top replaces the Refresh button ([body-state.md](body-state.md#the-call)).
- **Why:** the owner found crons + a watcher + an 11 am no-sleep fallback overcomplicated; on Dec 19 the call waited until 11:05 (feedback 7bcfa371, 208cb629).
- **Instead of:** making the call after cron syncs, waiting until 11 am without sleep, a Refresh button at the bottom of Today.

## 2026-12-10

### Lift progress: estimated max against the goal, goals kept over time
- **Decided:** each lift gets a page: estimated max vs goal on one scale, a chart of each session's estimated max toward a dashed goal line, the last 5 top sets, and the goal history (reached, changed, dropped). Only heavy top sets are logged. Every record has a manual form as well as the chat ([exercises.md](exercises.md#training)).
- **Why:** the owner couldn't see progression, the 295 squat and 245 bench maxes were hidden behind higher estimates, goals were chat-only, and changing a goal overwrote it.
- **Instead of:** weight-lifted lines (zigzag with mixed reps), a best-of-4-weeks step line and bars per session (all mocked and turned down); logging every set (waits for live workout mode, on hold).

### Muscle pills: days since worked, red until worked this week
- **Decided:** Training's muscle card lists every muscle with days since it was last worked and no points number; red until worked this calendar week, a check at 2 points.
- **Why:** hard-hit muscles dropped off the old "Missing this week" card (feedback 7778554a, 5f07a88c); the owner manages to the week.
- **Instead of:** red for under 3 days, or for 7+ days rolling.

## 2026-12-05

### Training limits are only illness and a bad injury; the rest is advice
- **Decided:** the call's hard limits come only from illness and a bad (3) injury. Readiness, soreness and the training rules ("At most 2 hard days in a row", after-heavy-day caps, no back after forearms, one hard day a muscle a week) are advice: the morning call follows it by default and may go past it with a reason, and when the owner asks for something it advises against, the chat revises the call and says what the advice was, without refusing ([body-state.md](body-state.md#the-call)).
- **Why:** on Nov 18 the hard-streak cap gave medium pull over legs untouched for six days on a green day, and on Nov 29 the call wouldn't allow light side delts and triceps the owner wanted (feedback 91ccfff7, 517e5c0e). The owner leads their own training.
- **Instead of:** guardrails that can't be lifted; owner-editable rules.

### A recap of last week in Monday's brief
- **Decided:** on Mondays the morning call writes a 3-4 sentence recap of the week that just ended from its totals, shown above the day's call on the morning card and in the chat (feedback 8db4a3cc).
- **Why:** the owner wants the week summed up at its start, with one thing to carry forward.
- **Instead of:** a separate weekly screen or a push.

## 2026-12-04

### Chats carry across days as summaries; every turn at medium effort
- **Decided:** each day's chat starts fresh, and a conversation that's been left behind gets a short note from Claude. The chat and the morning call read the last week's notes. Every chat turn runs at medium effort.
- **Why:** the owner wanted continuity without replaying every thread (December 4, 2026), and the same effort for everything rather than guessing per message.
- **Instead of:** one rolling thread with older turns summarized; low effort for logging and higher for conversation.

### Profile replaces memories and the Chat tab
- **Decided:** the old memories are retired (all marked forgotten, not deleted) and the chat no longer saves or reads them; the profile is the one picture of the owner, for the chat and the morning call. Training preferences return through the profile's What works. The Profile tab takes the Chat tab's place; the chat is the floating button on every tab, and `/chat` stays for reminders. `/memories` redirects to Profile.
- **Why:** the owner wanted to start fresh with the profile rather than fold a dozen flat notes into it (December 4, 2026), and wanted the profile one tap away.
- **Instead of:** folding memories into the profile; a Memories page beside it; Chat as a tab.

### The chat is rebuilt around a profile of the owner
- **Decided:** a profile in prose sections (direction, goals with their why, now, people, what works), about 800-1,000 words, versioned, always in context for the chat and the morning call. It's seeded by a chat interview. Anything Claude infers (in chat or dreaming) is proposed and applies only when the owner accepts. The chat's prompt is rewritten around the profile, with the logging rules loaded on demand. No agent framework. Plan: [chat-redesign-plan.md](chat-redesign-plan.md).
- **Why:** the chat feels robotic and doesn't know the owner's life (December 4, 2026). Its ~6,800-word prompt is almost all logging rules, and memory is a dozen flat notes.
- **Instead of:** dreaming applying changes on its own with Undo, and a 150-250-word "About you" rewritten nightly ([dreaming.md](dreaming.md), November 28, 2026); adding a framework such as LangGraph.

## 2026-12-02

### Split tags on each workout
- **Decided:** each logged workout can be tagged with what it counts as in the week's split (strength, cardio, core, mobility), in the Training editor or by the chat. Untagged workouts count by type and muscles as before: lifting is strength, runs cardio, pilates and yoga mobility. Muscle points never depend on tags. The chat also sets the workout type to what the session mainly was, so a few strength moves inside aerobics don't make it strength.
- **Why:** dead hangs during an aerobics session were logged as a strength workout and counted toward Strength (December 2, 2026). Sometimes a strength block inside aerobics should count, so no rule on type or muscles gets both cases right; the owner decides per workout.
- **Instead of:** deciding the kind from muscles alone; a rule that an "other" or class session with Cardio or Mobility can't be strength.

### Missing this week shows muscles at 2 points as done
- **Decided:** in Training's Missing this week, a muscle at 2 points this week counts as done: its pill turns muted with a ✓ and moves to the end. The rest show the points to 3. Every pill shows the days since the muscle was last worked ("3d", "today"). Ties go to the muscle worked longest ago. The hit (3) and the goal (4) are unchanged everywhere else.
- **Why:** the "1 to go" pills were mostly small muscles that got partial credit from bigger lifts, and they read as noise. Ties fell back to a fixed list order (chest before back even when chest was hit more recently). Mixing weekday and day-count labels was confusing (December 2, 2026).
- **Instead of:** "1 to go" pills for muscles at 2 points; hiding them (tried the same day: the owner wanted to see them as done); ties broken by a fixed muscle order; weekday labels within the week.

## 2026-11-28

### A Memories page; what the owner says is theirs
- **Decided:** a Memories page (`/memories`, "Memories" in the title bar) lists everything remembered by kind, with a lock on the owner's own; tap to edit, mark over or reached, or forget, and add new ones. What's saved there is the owner's (`told`). In chat, `told` now covers anything the owner states themselves (a fact, a goal, a preference), not only "remember …". Dreaming ([dreaming.md](dreaming.md)) will never change told memories, and what it may change otherwise depends on the kind.
- **Why:** before memory is built up automatically, the owner needs to see and correct it, and facts they give should accumulate untouched (November 28, 2026).
- **Instead of:** memories in chat only (November 24, 2026).

### Exercises are the source of truth; top sets and goals hang off them
- **Decided:** an `exercises` list the chat fully manages (create, update, merge, delete), each with aliases, a measure (weight × reps, bodyweight reps, hold) and its muscles by the body map's names. Notable top sets and goals belong to one exercise each. The list starts empty and grows from chat. Muscle points still come from workout sessions, not top sets. Training shows Lifts & goals per exercise. Full set tracking can come later on the same exercises.
- **Why:** goals and PRs need a real model (feedback e51dc70b, 33450487); the owner wants a single source of truth for exercises that the agent can manage and that links to the body map.
- **Instead of:** a loose `performances` log keyed by exercise name, and lift goals as memory targets (both built and replaced the same day); seeding a catalog of common lifts; top sets earning muscle points (double counting).

### No to-do list in the app
- **Decided:** the app doesn't keep the owner's personal to-dos. The feedback list stays for app work only: bugs, ideas and changes.
- **Why:** to-dos mixed in with app bugs don't make sense, and a to-do list isn't worth managing here (November 28, 2026). "Remind me Tuesday" still works as a memory's follow-up day.
- **Instead of:** a `todo` kind in `app_feedback` (built and removed the same day); a separate to-do table.

### Recovery: a robust HRV baseline, and resting HR can't offset bad HRV
- **Decided:** recovery judges HRV (on a log scale, 80% of the score) and resting HR against the 30-day median and typical spread, and a low resting HR no longer makes up for a down HRV ([scores.md](scores.md#recovery)).
- **Why:** the morning after 7 beers, HRV less than half its usual, scored 54 yellow; the owner expected red (feedback f1d058ad). It's now 19.
- **Instead of:** only reweighting HRV, which still left that morning yellow.

### The owner leads training; points are a guide
- **Decided:** the owner plans their own training. Days they plan in chat are stored in the call's week with `theirs` true and carried forward by each morning's call (`theirPlan` in `lib/body-state/call.ts`); the coach fills only the days they left open and changes one of theirs only when their body, an ailment or the guardrails say so. Planning puts spacing and soreness first (no muscle or region again within 2-3 days, no side delts on sore shoulders); 4 points a muscle a week is a rough guide, and a muscle can stay short.
- **Why:** the planner scheduled a second pull session 3 days after pull and side delts on sore shoulders to chase points, and each morning's call rebuilt the week without seeing the plan the owner gave in chat (feedback 22d365c3, 9ad24bbb).
- **Instead of:** planning every day left so each muscle reaches 4 points by Sunday; a hard-coded spacing guardrail.

### The chat starts from the last week, not only from memories
- **Decided:** every chat turn carries `<recent_days>`: the last 7 days of stored body-state headlines (earlier days only what wasn't good) and 14 days of journal entries, about 1.4k tokens.
- **Why:** on November 26 the chat said it barely knew the owner after months of logging, until they pushed it to read their journal and habits (feedback b3416b4d).
- **Instead of:** relying on Claude to call the tools first (it didn't); loading months of raw history into every turn.

## 2026-11-24

### Memory v2: kinds with their own life, areas that say where they're used
- **Decided:** memories are preferences, situations, goals, facts and patterns, each tagged with the body-state areas it belongs to (plus `chat`). Code delivers them: every chat turn gets only a small core (goals, live situations, chat preferences, facts while 20 or fewer); training preferences ride on the workout tools and the morning call; food preferences on the meal tools; live situations show in the body state's mood, career and relationships areas. Situations need a review day and fade a week after it unless updated. A weight goal carries a target measured against the weigh-ins. Pushback on a recommendation is saved as a preference, not filed as app feedback. Spec: [memory.md](memory.md).
- **Why:** v1 loaded every memory into every turn and saved one memory in about 200 messages. The owner's "I don't like pull after heavy chest" became an app bug report, so the next call never saw it. The owner: memories differ in how long they last and where they matter, and loading them all everywhere is primitive.
- **Instead of:** v1's one list in every turn; a hard-coded "no pull after chest" guardrail; Claude looking memories up on its own (v1 showed it doesn't); situations changing area statuses or quieting the illness check.

### The chat drafts only what the owner says they did
- **Decided:** a plan (today's call, its week, what's due) is never evidence of a workout. When the owner doesn't say what they trained, the chat asks before drafting.
- **Why:** on November 24 the chat logged "a solid workout" as the planned pull day; it had been legs (feedback 740a4640).
- **Instead of:** filling the draft from the plan and asking the owner to correct it.

## 2026-11-22

### Training: no Next up; split tiles first, then zones and body map in a swipe gallery
- **Decided:** Next up is gone from Training. The split tiles (Strength, Core, Cardio, Mobility against their weekly targets) sit at the top, always. Under them, heart-rate zones (shown first) and the body map swipe one card at a time, labels above, dots below. Then Missing this week, then one timeline, **Last 7 days**: each of the last 7 days (rolling, not the calendar week) with what was done and the points it added; tapping a workout opens its full card (zones, label, merge, edit), and Earlier adds 7 days. It replaces the calendar-week Workouts list and its type filter. Claude's daily call is still made and still shows on Today's check-in.
- **Why:** after the heat map and 14-day list went, the owner couldn't tell what they'd done the last few days when planning the week ahead. They didn't find the plan useful on Training ("screw the plan") and wanted the split tiles visible whatever the page shows. With Last 7 days in place, the Workouts list only repeated it with bigger cards.
- **Instead of:** bringing back the 14-day list of full cards; Last 7 days alongside the Workouts list (tried the same day, redundant); keeping Next up in the gallery (tried and rejected the same day); stacking every card.

### Training: "Missing this week" and a week of workout cards replace the heat map
- **Decided:** the week-by-week grid is gone. Under the body map, "Missing this week" shows each muscle under 3 points as a pill with the points still to go, red for untouched; a muscle at 3 or more drops off. The workouts list shows one calendar week at a time, paging back, and each card says what it added to each muscle ("Quads +3"). Mockups and the full tab: https://claude.ai/artifact/7LTZKBwHuVEp1V9i6LmMSJ (option D).
- **Why:** the owner found the heat map hard to read and couldn't see which muscles were short (feedback 9ed54589, a3097897). A timeline of workouts says what was trained when; the pills say what's left. 3 is a hit, so a muscle at 3 isn't "missing" even though 4 is the goal.
- **Instead of:** a "still short" list grouped by gap (A); a timeline with a running tally (B); a bar per muscle with the days that hit it (C); keeping the 14-day list alongside a week view; listing muscles at 3 too.

### The owner sets their own heart-rate zone goals
- **Decided:** the weekly zone goals (moderate, vigorous, peak) are the owner's to change: "Edit goals" on Training's zone card, or in chat, which drafts a card with old and new values that saves on Save. They're stored with the daily targets (`user_macro_goals`); 150, 75 and 10 stay as defaults. Everything that reads the goals (Training, Today's zone tiles, the body state and the daily call, the chat's health tool) reads the saved ones. Claude can say a number looks unrealistic, but doesn't refuse it.
- **Why:** the owner found no way to change them anywhere (feedback 152b8ad8) and called it a big gap; until now changing them took a code change.
- **Instead of:** goals fixed in code; editing them in Today's Goals panel (the zones live on Training); a chat tool that saves straight away (every other chat change goes through a card).

## 2026-11-20

### A habit's past days keep the rule they had
- **Decided:** changing a habit's goal, bands, cutoff, days or direction starts a new version of its rule that day (`habit_rules`); each day is colored, counted in streaks and read by the chat and body state by the version in force then (`habitOn` in `lib/habits.ts`). Logs before the first version use the first.
- **Why:** the owner changed Gaming from an hour to none and saw old 40-minute days turn from green to missed (feedback b2912b55). A day's color should say how it went against what the owner was aiming for then.
- **Instead of:** one rule on the habit row judging all history; a "from" date picked on each edit.

### Sleep consistency over 14 nights, with a 30-minute grace
- **Decided:** consistency averages the Sleep Regularity Index over 14 nights instead of 7, and bed or wake times within 30 minutes of the night before count as the same. Sleep isn't "irregular" (kept from good) until consistency is under 86, about three late nights in two weeks. Detail and numbers in [scores.md](scores.md#sleep).
- **Why:** the owner found it too harsh (feedback 838baccf): one late night held it at 75 through four regular nights. Their view is that a night out shouldn't count against normal sleep; over 14 nights it costs about 6 points.
- **Instead of:** the 7-night published index; weighting recent nights more (the owner preferred a longer window); 21 nights (too flat to say anything); a median of pairs (hides a pattern of late nights entirely).

## 2026-11-13

### Weight from the smart scale, on Today under Nutrition
- **Decided:** weight syncs from Google Health from any source (the owner's FITINDEX scale arrives through Apple Health), at most one reading a day: the scale first, then a Fitbit entry, then anything else, the earliest within a source; days without a weigh-in have none. Body fat isn't synced. Today's Nutrition card ends with the latest weigh-in, its date and the change since the one before; tapping it charts every weigh-in. The chat sees weigh-ins through `get_health` and reads the trend, not one reading.
- **Why:** the owner wants weight tracked (feedback c5204209) and saw it in the Google Health app; the sync kept Fitbit records only, so 18 scale weigh-ins since March were dropped. Weigh-ins come every week or two, so a daily view would be mostly empty.
- **Instead of:** Fitbit-only weight; every reading from every source (MyFitnessPal copies the scale's); body fat; a timeline row or its own chart page; chat only.

### The daily call plans to the end of the week
- **Decided:** Claude's daily call also plans each day left through Sunday so every muscle reaches its 4 points, rounding several short muscles into one session when few days remain, and putting first the muscles that also missed last week ([body-state.md](body-state.md#the-call)). Next up shows the days; the chat keeps them in step when it revises the call.
- **Why:** the owner wants the week closed out ("one day left and I haven't done calves, chest and biceps: round out all of them"), and a muscle missed two weeks running matters more than one done last week.
- **Instead of:** a call for today only, with the week left to the next morning; a rules-made multi-day plan. Calendar weeks, not rolling, to match the week grid, the weekly points and the zone goals.

### Every daily call is kept for evals
- **Decided:** each daily call and each chat revision is appended to `daily_calls`, never overwritten ([body-state.md](body-state.md#the-call)). Next up's "Why this plan" is a dropdown holding Claude's note, its plan for each open injury and its reasons.
- **Why:** the owner wants evals later to record when a suggestion was good or not; a chat revision overwrote the morning call on `body_states`, so the original was lost.
- **Instead of:** only the latest call on `body_states`; a "Why this?" text toggle with injury plans mixed into the reasons.

### Training rebuilt: a short Next up, concise zones, one Workouts list with zone bars
- **Decided:** Training runs Next up, Heart-rate zones, Body map, Week by week, Workouts ([training-plan.md](training-plan.md#what-the-training-tab-reads)). Next up is the headline, the work as pills by intensity, a "Why this plan" dropdown with the coach note, its plan per injury and the reasons, and the split tiles. The zones card is one line per zone (bar to goal, minutes, pace) with the bpm range and usual week on tap. Workouts is one list by day over 14 days, rest days included, each watch workout with its minutes per zone as a stacked bar; unlabeled ones get Label on their card. Week by week stays as it was for now.
- **Why:** Next up was too wordy, with too much going on (owner). Feedback 652a161d asked for time per heart-rate zone on workouts; the watch already gives it per workout, so it's shown, not newly stored. Picked option A for Next up, D1 (one stacked bar) for the zones on a card, and the ladder made concise from https://claude.ai/artifact/3FZGayqyayLU6Yu3ntEn2e.
- **Instead of:** Fresh and Out chip rows, "Or:" and "After that:" on Next up; Next up as a lift-plus-cardio plan with the zone goals in it (B); session rows with intensity bars (C); four zone columns per workout (D2); zone bpm on a strip with an average tick; separate Last 7 days, Unlabeled and Recent workouts cards; strain on the workout cards. Week-grid redesigns (point bars, every muscle by day, just the gaps, tiles, group rings with or without days) were mocked and none taken.

## 2026-11-10

### Habits tab: log today, the week, streaks
- **Decided:** the Habits tab leads with Log today (one tap per habit) and a 7-day grid with weekly paging, habit-days met against the week before, and each habit's streak and best ([journal-habits-plan.md](journal-habits-plan.md#habits-tab)); settings, reminders and the journal sit behind buttons.
- **Why:** the owner couldn't see how he was doing, and logging in the 14-day grid was clunky. Picked B (the week as a grid) from three mockups, asking for better streak tracking.
- **Instead of:** the 14-day grid as the logger, with the check-in, journal, settings and reminders stacked on one page; habit rows with a 28-day strip (A); weekly trend columns with a Claude note (C).

### Training shows heart-rate zones as a warm ladder; goals moderate 150, vigorous 75, peak 10
- **Decided:** a Heart-rate zones card on Training: zones stacked by heart rate with their bpm bounds, a warm color ramp that heats up going up, this week's minutes against each goal, the 4-week average and the pace ([training-plan.md](training-plan.md)). Weekly goals drop to WHO's low ends: moderate 300 to 150 minutes, vigorous 150 to 75; peak 25 to 10.
- **Why:** the zone goals (November 1) only showed inside Today's Strain panel, so a week that missed all three went unnoticed. Picked from four mockups (bars, tiles, the ladder, weekly columns), then warm over cool-to-hot. 300, 150 and 25 were far from averages of 124, 38 and 2.
- **Instead of:** the goals only on Today; a grey ladder; moderate 300, vigorous 150 and peak 25.

### Lean on Claude's judgment, not lists and patterns
- **Decided:** where something needs judgment (which muscles an injury affects, whether two words mean the same thing, how much to spare a sore shoulder), Claude decides and says why; code keeps only structure (the tag keys, the severity scale, the tracked muscles), facts and the owner's own rules (a bad injury rests its region). Open vocabularies (tag values, symptoms, body parts) take any words and only fold exact variants together. Claude's call names how it treats each open injury, and code checks that it did, not what it said.
- **Why:** a fixed body-part table filed a jaw under the neck; a closed symptom list pushed "ringing ears" into a note nothing counts; a synonym table and name patterns (drinking by "alcohol", "beer") break on the next new word. The owner: "I just wanna lean on Claude's intelligence where possible. I don't wanna hard code or do regex."
- **Instead of:** `BODY_PARTS`, a closed symptom list, tag synonyms, matching words in the call's reasons.

### What a habit does to the body is measured, not set
- **Decided:** which numbers a habit moves (sleep, HRV, recovery, resting HR) comes from comparing the owner's mornings after it with mornings without it, as part of causes and effects ([body-state.md](body-state.md#causes-and-effects)). No hand-set flag. Until then drinking stays recognized by name.
- **Why:** a hand-set `affects` flag (from feedback c16e0881) was built and got it wrong against the data the same day: alcohol barely moves resting HR, and nicotine moves HRV and recovery almost as much as alcohol. The owner: the impact should be derived from actual numbers.
- **Instead of:** an `affects` flag per habit set from chat or the Habits tab (built and removed November 10, 2026; the column was dropped).

### Journal tags: a key, a value, and how it felt
- **Decided:** tags are four fixed keys, each feeding a body-state area: `with` (who), `did` (what other data doesn't cover), `work`, `stressor` (what was behind stress). Each tag can say how that part felt (good or bad), and a key alone carries a feeling ("work felt bad"). No tags for what other data has. The owner's 33 entries were retagged from their text ([journal-tags.md](journal-tags.md)).
- **Why:** free tags drifted into 30 different words that said little. Research on mood trackers and daily-experience studies (the Day Reconstruction Method, the Daily Inventory of Stressful Events) points to who, what, and how each part felt. Retagging showed neutral tags lose "work feels dreadful" on a good day; the owner wouldn't take an exception for work on the first try, so feelings became part of every tag.
- **Instead of:** free tags in categories; neutral key:value tags (October 17 plan); a work-only exception; a work-motivation rating (one more question at check-ins).

### Ailments: illness, injury and pain last until they're over
- **Decided:** illness, injury and pain are ailments, records that last and end, several open at once, shown together under Today's scores ([ailments.md](ailments.md)). They're reported on the journal card, never logged separately. Nothing expires: an ailment stays open until the owner says it's gone, and each morning's call asks about every open one not reported that day. Claude weighs injuries when it makes the day's call: each body part affects the muscles that load it, and below bad there's no fixed limit, only a check that working them past light comes with a reason naming the ailment. The one hard rule: a bad (3) one rests its whole region (a bad shoulder is the whole upper body) and nothing hard. The rule-based fallback stays cautious and skips affected muscles. The cause is a guess at first, linked to the workouts it may have come from, so causes and effects can be measured later.
- **Why:** shoulder pain on November 10 reached nothing: the plan still allowed shoulders. Illness was one severity per day and couldn't hold a cold and an injury at once. Pain fades without being mentioned, but guessing when it's over is worse than asking.
- **Instead of:** `illness_days` and `draft_illness`; fixed limits per severity (mild light, hurts out), which the owner rejected the same day: limits should be weighed when Claude decides; injuries expiring after a few days without a report; journal tags as the record. 

## 2026-11-06

### Claude makes the day's call each morning
- **Decided:** each morning Claude makes the day's training call inside code-set guardrails (illness, readiness, sore muscles, the training rules) and writes a coach note and one question ([body-state.md](body-state.md#the-call)). It's ready around 7 am Eastern, or when the app first opens once last night's sleep is in, shown on Today's check-in, as Training's Next up and as the day's first chat message. The chat revises it when something said changes the plan. Voice: a coach, warm and supportive, and direct. No push yet: waiting in the app is enough.
- **Why:** the rules can't read the journal, memories or context, and the owner wants Next up to be intelligent, not purely rule-based. Guardrails keep Claude from ever suggesting more than the body allows.
- **Instead of:** rules alone; a second Claude run after every check-in answer (slower; the chat revises instead); a morning push (later, if wanted).

### The chat keeps memories, saved on its own
- **Decided:** the chat keeps short memories about the owner (about them, goals, ongoing situations, patterns) and starts every turn with them, so it can follow up on its own and connect what's going on with goals and data ([brain.md](brain.md#memory)). They save right away, and always when the owner says "remember", with a small "Remembered" line and Undo under the reply. They live in the chat only: no page; the owner asks what it remembers or tells it to change or forget something. A first version to test; the owner plans a fuller system later.
- **Why:** each chat starts fresh every day, so the chat forgot what the owner told it and felt like data entry rather than a health companion (feedback 63863809).
- **Instead of:** a card to save each memory (tedious, would be skipped); a memories page (later, with the fuller system).

### Next up reads readiness: recovery, drinks, strain run and food
- **Decided:** Next up takes the body state's readiness (`readinessOf` in `lib/body-state/build.ts`, scored in [body-state.md](body-state.md#physicaltraining-whats-due)): red recovery, drinks last night, hard days in a row and a rough food day add points; 2-3 is an easy day (nothing hard, leg day last), 4+ is rest or active recovery. A strenuous watch day (strain 14+) now counts as a hard day, not only sessions logged hard. Training's Next up for tomorrow doesn't use it: tomorrow is planned again in the morning.
- **Why:** on November 3 it suggested leg day after wine, a big food day and three strenuous days in a row (the owner: "the worst idea"). The rules only knew soreness, days since and illness.
- **Instead of:** soreness and days since alone; letting Claude make the call (planned, feedback a21ebf4a, inside these guardrails).

### The body map reads the body state
- **Decided:** Training's body map takes each muscle's soreness, points, days to fresh and out reason from the body state, so it agrees with Today and the chat. Tapping a muscle shows how long since it was last hit (today, yesterday, N days ago). Days since hit counts any work, today's session as 0; day types count medium or hard only.
- **Why:** the chat said Lats and Chest were 4 and 6 days since hit right after a pull-up and pushup session (`lastHitOf` leaves out the planned day, which is right for Next up, not for the state).

## 2026-11-01

### Weekly targets go by the calendar week; recovery stays rolling
- **Decided:** the 4 points per muscle, the split (strength 4, cardio 2, mobility 2) and the heart-rate zone goals count Monday to Sunday. Training's week grid pages by calendar week (This week, Last week, N weeks ago). Readiness doesn't reset: soreness, days to recovered and the no-second-hard-day rule still look back day by day, so Next up won't push a muscle on Monday that was hit hard on Sunday. Training's "Last 7 days" card stays a log of the last 7 days.
- **Why:** the owner finds grouping by week helps a lot, and a rolling window has no fresh start and drops a big day off a week later; but the body is dynamic, so recovery can't follow the calendar.
- **Instead of:** a rolling 7 days for the targets (until this date); calendar weeks for readiness too.

### Heart-rate zones are Fitbit's four, shown in Strain's trends
- **Decided:** zones are Fitbit's light, moderate, vigorous and peak (`lib/health/zones.ts`). Fitbit sets them from heart-rate reserve (on the owner's data moderate starts near 40%, vigorous 60%, peak 85%), so the bpm shift a few beats with resting HR; a custom max HR in the Fitbit app moves them. Strain's trends show workout minutes per zone this calendar week (ignored recordings left out) with each zone's current bpm. The chat sees each workout's zone minutes, the range's totals, the goals and the current bpm through `get_health`.
- **Why:** the owner wants weekly minutes per zone to tune workouts and cardio. Fitbit's bands are already in the data; custom 5-zone bands would need minute-level heart rate, which isn't synced.
- **Instead of:** our own zone 1-5 from minute heart rate (later, if Fitbit's bands prove too coarse); counting all-day zone minutes (stairs and errands can't be planned around).

### Strain's trends: the day, then the week's heart-rate zones
- **Decided:** tapping Strain shows the day (its workouts as Training lists them; today with nothing done yet, Training's suggestion as "Up next"; a past day with none, "Rest day"), then four zone tiles: workout minutes per zone this calendar week (Monday to Sunday, through the day shown) against goals of moderate 300, vigorous 150 and peak 25 (`ZONE_GOALS` in `lib/health/zones.ts`), red while short. Every workout counts, lifting included (peak during a lift is peak). Each tile shows the pace: Done, On pace or "N behind" against the goal's share of the week's finished days (on today, today isn't finished, so Monday starts on pace); red only when behind. Light has no goal. Recovery's resting HR and HRV charts shade a normal band (within 3 bpm and within 20% of usual), whose bad edge is the red-dot threshold.
- **Why:** the owner found the 7-day strain bars useless, and wants the week's training breakdown (split tiles, the day-by-day list) to stay on Training. Goals are hard on purpose: the owner wants to push cardio for a lower resting HR. Moderate and vigorous are the tops of WHO's 150-300 moderate and 75-150 vigorous minutes a week; peak 25 is the top of what HIIT studies use (about 12-25 minutes a week near max heart rate). The four weeks before averaged about 215, 105 and 15.
- **Instead of:** the bars; Training's week list and split tiles in the panel (tried the same day); WHO's floors (150, 75) and peak 10 as goals, too easy; a rolling 7 days for the goals (no fresh start, and a big day dropping off lowers the number even after training); counting cardio workouts only (peak during a lift should count); week-paging on Sleep, left for an analysis page with custom charts (backlog).

## 2026-10-31

### Sleep is a score: duration against a need that moves, plus consistency
- **Decided:** Sleep on Today, the day strip and in Recovery is a sleep score, 70% duration (asleep / need) and 30% consistency (a Sleep Regularity Index over 7 nights). Need is 8 h plus up to 30 min after a hard day (strain above 10), a quarter of the recent sleep debt (up to 60 min) and 45 min when sick, capped at 9 h 30 m. Sleep's trends show each night from bedtime to wake time over the usual night, with the score, need and consistency below. Each score card has two rows under its bar: Sleep shows the score up top, then "7:45 of 8:40" (asleep of need) and "87% consistent"; Recovery "HRV 45 ms" and "RHR 58 bpm"; Strain "8.5k steps" and "4.2 activity", the workouts' strain alone on the same 0-21 curve (shortened November 1, 2026). Detail in [scores.md](scores.md#sleep).
- **Why:** the owner wanted Whoop's idea with their own spin; regularity is well supported as mattering alongside duration. The owner found a 10-hour need absurd and an 8 h 45 m need after a workout too high: debt is measured against the 8 h baseline so a raised need can't feed on itself, and the strain bump is gentle because the evidence for it is weak.
- **Instead of:** asleep / a fixed 8 h; a 4-night consistency (too jumpy); a 10-hour cap.

### The README leads with the body state
- **Decided:** the README opens with the body state as the project's core idea (shape, an example from demo, principles, versioned storage), then the data flow from raw watch payloads to views to the daily model. The screenshots show demo's six weeks, which include a cold the watch flags a day early and weekend drinks, so the model has something to show.
- **Why:** the data modeling is the most interesting part of the project to show; the old README described the app as a logger and predated the body state and the Training redesign.

### Today drops the "Last 7 days" tiles; Nutrition opens its week
- **Decided:** the four trend tiles at the bottom of Today are gone. Sleep, Recovery and Strain already open their 7-day trends from their scores; tapping the Nutrition title now opens the week in one chart, calories as bars and protein as a line, each as a percent of its goal so they share one y-axis (the tooltip shows the real values), plus a few averages.
- **Why:** the tiles repeated what the drill-downs show.

### Training drops the due list under the body map
- **Decided:** the "Due" chips and the points note under the body map are gone; Next up, right under it, says what to train.
- **Why:** the list was always full and repeated Next up less concisely.

### Caffeine and added sugar are part of nutrition
- **Decided:** every meal item carries caffeine (mg) and added sugar (g), estimated by the chat with the macros and summed per meal (`macro_entries.caffeine_mg`, `added_sugar_g`). Goals add a caffeine limit (200 mg), a caffeine cutoff (2 PM) and an added sugar limit (36 g), set in the Goals panel. They're stored for tracking over time and analysis, not shown on Today (a first version with Nutrition card lines and meal chips was taken off the same day at the owner's request). The chat's meal card shows them, and the chat mentions late or heavy caffeine once; yesterday's late or heavy caffeine is a body-state explanation for poor sleep and low recovery.
- **Why:** the owner wants caffeine and sugar tracked as nutrition, with caffeine's timing tied to sleep.
- **Added, not total, sugar:** added sugar is what health guidance limits; fruit and plain dairy count as 0.
- **No backfill:** meals saved before October 31, 2026 have neither (null), so their days show "–", never zero.
- **Instead of:** tracking caffeine as a habit.

### Habits carry their own color bands
- **Decided:** each habit can store where a missed day turns orange and red (`band_orange`, `band_red`, in the habit's measure), set through chat or the Habits tab. Yellow starts past the goal for limit habits and under it for build habits. Habits without bands keep the default steps. [journal-habits-plan.md](journal-habits-plan.md#goal-met-or-missed).
- **Why:** the owner wanted gaming yellow for any time, orange to 90 minutes and red past it, and wants to tune habits like this without a code change.
- **Instead of:** hard-coding gaming's thresholds.

### The chat talks first and logs when something is reported
- **Decided:** the chat is a health assistant that also keeps records, not a logger that also chats. It decides per message: reports ("had eggs", "chest day, hard", "2 beers"), check-in answers and "log that" get drafts; questions, venting and conversation get a real answer, with observations from the owner's data and a recommendation when one helps, and no drafts. "Just chatting" or "don't log this" turns drafting off for the conversation. Feelings shared in conversation get a small **Save to journal** button (a journal draft with `offer: true`), one tap to keep, instead of a full card. Check-ins ask about missing habits once. [brain.md](brain.md#talking-and-logging).
- **Why:** every message produced a card, so the chat felt like a data-entry form ("a glorified CRUD assistant"). In one evening it asked about unlogged habits five times and answered "I binged chasing dopamine" with a journal card and a request for what else to log.
- **Instead of:** a Log / Talk switch in the composer (more friction, easy to forget) or never journaling conversation (loses entries worth keeping). Memory across conversations is a separate, later step (feedback fa2e1bba, 63863809).

### The check-in can be swiped away
- **Decided:** Today's check-in goes away once it's answered in chat (a "Morning check-in: …" or "Evening check-in: …" message that day) or a journal entry of its kind is saved, and it can be swiped (or tapped ×) away for the day; the morning and evening check-ins are separate. Dismissals live in a cookie.
- **Why:** a quick reply led to a sick-day card but no journal entry, so the card stayed up after the owner answered it.

## 2026-10-30

### Temperatures show in Fahrenheit
- **Decided:** sleep temperature reads in °F everywhere it's shown (Today's vitals table, the body state's and illness detector's reasons, the chat's health lines), through `fahrenheitDelta` in `lib/health/units.ts`. Data and thresholds stay in °C, as Fitbit reports them (+0.4°C, shown as +0.7°F).
- **Why:** the owner thinks in Fahrenheit.

### Today goes back to its earlier layout, with three body-state pieces
- **Decided:** after using the Body card, the owner preferred the earlier Today: the Sleep / Recovery / Strain score card, the Nutrition card (calories, macro bars, water), the timeline, the "Last 7 days" tiles and goals, with the day strip's sleep / recovery / strain dots. Kept from the body-state screen: the check-in card at the top (morning until 5 pm, then evening; each goes away as soon as it is answered, which replaced a close button; the evening one has quick replies only, no text box, since the chat has two other entry points), each score's trends opened by tapping it (Recovery first, then Sleep and Strain at his request), and a sick line under the scores while sick, easing back or showing early signs.
- **Why:** the four small tiles didn't make his main numbers stand out, the closed area rows looked cluttered, and Load added nothing. Mockups of bigger tiles (https://claude.ai/artifact/8y8aZENqJwtXGc3wpTYsa7, options A to F) didn't win him over.
- **Instead of:** the one Body card below (tiles, area rows, Fuel as an area, water quick-adds) and the day strip shaded by status. The body state itself is unchanged and still feeds the chat, the check-in and Training.

### One Body screen: week strip, check-in, the day's state, the month
- **Decided:** the body state gets one screen, artboard 5 of https://claude.ai/artifact/5T38oJyMKqq3KZDvcahubW: a week strip shaded by status that picks the day; the morning check-in (the agent's brief and call, quick replies, a box to say more; the answer becomes the morning journal entry); the day's domains and areas, the area driving the status open with its trend and signals; the month calendar and "What happened" with Sick / Not sick / Not sure on unexplained early signs.
- **Instead of:** separate drill-down, history and check-in screens (artboards 2-4), which the owner liked individually.
- **Trimmed after use (same day):** the month calendar with "What happened", the Mental and lifestyle card and the illness row on well days came off Today; the illness row's "Watch" line repeated Vitals. Today shows the body through Physical and Fuel; mental and lifestyle stay in the body state for the chat and check-in. Asking about unexplained early signs moves to the check-in.
- **Physical and Fuel are one Body card** (artboard 7A): four tiles (Sleep, Recovery, Strain, Fuel), then short values rather than sentences ("HR 60 · HRV 52"), fuel as an area, water at the bottom. Picked over a meter list (7B) and side-by-side panels (7C).
- **Recovery and vitals share a row** on Today: recovery is a function of HRV and resting HR. They stay separate areas in the body state.
- **Placement:** it becomes the Today tab itself, with what Today has now folded in ("the body is the focus of everything"): the week strip replaces the day strip, the check-in replaces the Check-in card, the scores sit at the top of Physical, nutrition and water become the Fuel card, then mental and lifestyle, the timeline, the month, goals. Draft: artboard 6. Built screen first; Claude's morning brief and push after.

### Body state is the core model
- **Decided:** one daily picture of body and mind that every part of the app reads (Home, Training's Next up, the chat, pushes), in three levels: domains (physical, mental, lifestyle), areas, signals. [body-state.md](body-state.md).
- **Why:** each part read its own data and they disagreed: Next up suggested a hard pull day while the owner was sick and the watch showed it. Nothing was stored, so the app couldn't look back.
- **Instead of:** a separate illness card, illness chat cards and a note on Next up (built the same day and called "lame").

### Code builds the facts, Claude judges inside limits, the owner's word wins
- **Decided:** facts and guardrails are deterministic code; Claude makes the daily call and writes the note within the guardrails, validated, falling back to the rules; what the owner reports overrides what the data suggests.
- **Why:** the right call isn't always a clear rule, but some limits (no lifting while sick) must hold.

### Statuses roll up as the worst known area
- **Decided:** each area has a status (good, ok, watch, low, unknown) from simple thresholds; a domain takes its worst known area's status and headline. Ties go to illness, then recovery.
- **Instead of:** weighted scores, which the owner has preferred to avoid ("simple rules you can check in your head").

### Recovery is soft
- **Decided:** only red recovery changes the day (light only); yellow still allows hard training.

### Claude may change the day type
- **Decided:** within the guardrails and with the reason shown ("journaled knee pain, so pull instead of legs"), not just intensity and wording.

### Other causes explain the numbers before illness does
- **Decided:** drinking, a late night, a hard training stretch and work stress are explanations. One only counts when it moves what drove the signal: work stress can explain a low HRV, not a raised resting HR.
- **Why:** the first version explained a rising resting HR away as work stress while the owner was getting sick.
- **Also:** work stress, sleep debt and drinking make getting sick more likely over days; that's a cause-and-effect link to measure, not an explanation.

### Journal tags and areas share one vocabulary
- **Decided:** the journal's tag categories and the body state's areas are the same things: Work feeds career, Relationships and Social feed relationships, `sick` and symptoms feed illness. Direction: one registry of areas generates the tag vocabulary.

### Lifestyle grows by area
- **Decided:** lifestyle starts with habits, career and relationships; more areas get added as the owner wants them. Adding one takes signals, a status rule, a headline and optionally an explanation kind.
- **Open:** whether habits stay under lifestyle or move under the areas they affect.

### Being sick is reported through the journal, plus quick buttons
- **Decided:** the journal entry records illness (severity, symptoms); quick buttons on the Home card give one-tap answers. Until the journal records it, an entry tagged `sick` counts as a Sick day.
- **Instead of:** separate illness chat cards.

### The morning check-in comes from the agent
- **Decided:** after the morning sync, Claude writes the day's brief from the body state, a push asks the owner to confirm what it sees, and the answer becomes the morning journal entry and any reports.

### Stored as JSONB, versioned per day, past days change
- **Decided:** `body_states` holds the whole state as JSONB with a schema version; code reads old rows through upgrade functions. A late entry rebuilds its day and the days after it as new versions; the newest version is the day's truth, older ones are what the app believed then. Unchanged rebuilds aren't saved. Trends read each day's newest version.
- **Why:** the model is young and will change; meals, journal entries and watch data arrive late.
- **Instead of:** frozen snapshots plus a separately rebuilt trend table.

### Causes and effects are hypotheses measured from the owner's data
- **Decided:** links (cause, effect, lag, expected direction) stored as data, seeded from physiology and added by the owner or Claude with approval; code measures each weekly, compares like with like, says "too few" under 8 cases, and keeps the history.
- **Instead of:** machine learning, which needs years of data and can't show its reasons.

### Statuses calibrated against October
- **Decided:** training doesn't set the physical domain's status (it's what's due, not how the body is); recovery goes to watch only under 50 after 3+ days not green; training watches only push, pull and legs.
- **Why:** after the backfill, Physical read "watch" on 21 of 30 October days, mostly training (17) and recovery (13). A status that's always on watch says nothing.

### Training watches day types, not single muscles
- **Decided:** a day type's "days since" is its middle muscle's, and the training area goes to watch when a whole day type has gone 7+ days.
- **Why:** some single muscle was always past 7 days, so training was on watch every day; lower back worked on back day made legs look recent.

### Any soreness keeps a muscle out of Next up
- **Decided:** slight soreness counts; Next up only suggests fresh muscles. A soreness mark and a workout on the same day take the higher level.
- **Why:** a muscle marked "slight" stayed in the suggestion while the body map said recovering.

### Rest-day rules
- **Decided:** no back the day after forearms or biceps, no chest the day after triceps; those muscles show under Out with the reason ("Lats · after forearms").
- **Instead of:** a separate "Not today" line, which read as janky.
