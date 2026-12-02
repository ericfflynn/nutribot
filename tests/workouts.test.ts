// Muscle names, intensity, weekly volume and the "Next up" plan
// (lib/workouts.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityCategoriesOf,
  activityCategoryOf,
  cleanTags,
  defaultTags,
  kindsOf,
  chooseMatch,
  currentMuscles,
  describeMuscles,
  groupDayIntensity,
  intensityOf,
  lastHitAgo,
  loadOf,
  muscleWeekOf,
  type SorenessReport,
  normalizeMuscles,
  suggestNext,
  splitOf,
  type TrainedSession,
  weekStartOf,
  weekStatus
} from "../lib/workouts";

// A Sunday: its calendar week is the last 7 days, so the week tests read as
// "the last 7 days" too. The Monday reset has its own test.
const TODAY = "2026-10-18";

test("legacy Abs counts for Upper and Lower Abs, not Obliques", () => {
  const sessions = [session("2026-10-17", ["Abs"], 5)];
  assert.equal(loadOf(sessions, "Upper Abs", TODAY).points, 2);
  assert.equal(loadOf(sessions, "Lower Abs", TODAY).points, 2);
  assert.equal(loadOf(sessions, "Obliques", TODAY).points, 0);
});

test("lastHitAgo is days since the newest hit, null when never hit", () => {
  const sessions = [session("2026-10-12", ["Chest"], 7), session("2026-10-16", ["Chest"], 5), session("2026-10-14", ["Back"], 5)];
  assert.equal(lastHitAgo(sessions, "Chest", TODAY), 2);
  assert.equal(lastHitAgo(sessions, "Lats", TODAY), 4);
  assert.equal(lastHitAgo(sessions, "Quads", TODAY), null);
});

test("split tags: defaults from type and muscles, stored only when different", () => {
  assert.deepEqual(defaultTags("strength", ["Chest", "Upper Abs"]), ["strength", "core"]);
  assert.deepEqual(defaultTags("run"), ["cardio"]);
  assert.deepEqual(defaultTags("yoga"), ["mobility"]);
  // Aerobics with dead hangs: cardio by default; the tag matches, so nothing is stored.
  assert.deepEqual(defaultTags("class", ["Cardio", "Forearms"]), ["cardio"]);
  assert.equal(cleanTags(["cardio"], "class", ["Cardio", "Forearms"]), null);
  assert.equal(cleanTags([], "class", []), null);
  assert.deepEqual(cleanTags(["strength", "cardio"], "class", ["Cardio", "Chest"]), ["strength", "cardio"]);
});

test("split tags replace the kinds from type and muscles; a sport stays a sport", () => {
  assert.deepEqual(kindsOf("strength", ["Forearms", "Cardio", "Mobility"], ["cardio", "mobility"]), ["cardio", "mobility"]);
  assert.deepEqual(kindsOf("class", ["Chest"], ["strength", "cardio"]), ["strength", "cardio"]);
  assert.deepEqual(kindsOf("sport", ["Obliques"], ["core"]), ["sport", "core"]);
  assert.deepEqual(kindsOf("strength", ["Forearms"], null), ["strength"]);
});

test("legacy names still read: Biceps and Abs are muscles of Arms and Core", () => {
  assert.deepEqual(describeMuscles(["Back", "Biceps", "Abs"]), ["Back", "Arms: Biceps", "Core: Abs"]);
});

test("a group listed with its own muscles keeps only the muscles", () => {
  assert.deepEqual(normalizeMuscles(["Shoulders", "Rear Delts", "Rear Delts"]), ["Rear Delts"]);
});

const session = (date: string, names: TrainedSession["muscleGroups"], rpe: number | null, muscleIntensity = {}): TrainedSession => ({
  date,
  muscleGroups: names,
  muscleIntensity,
  rpe
});

test("a muscle's intensity is its own, then its group's, then the RPE's", () => {
  const s = session(TODAY, ["Chest", "Triceps", "Front Delts"], 8, { Chest: "light", Arms: "medium" });
  assert.equal(intensityOf(s, "Chest"), "light");
  assert.equal(intensityOf(s, "Triceps"), "medium");
  assert.equal(intensityOf(s, "Front Delts"), "hard");
  assert.equal(intensityOf(session(TODAY, ["Back"], null), "Back"), "medium"); // no RPE counts as medium
});

test("chips mark muscles with their own intensity", () => {
  assert.deepEqual(describeMuscles(["Chest", "Triceps"], { Chest: "light" }), ["Chest (light)", "Arms: Triceps"]);
});

test("weekly volume sums the calendar week; soreness fades from the latest hard work", () => {
  const sessions = [
    session("2026-10-16", ["Chest"], 8), // hard, 2 days ago: 3 points, very sore fading to 1.5
    session("2026-10-17", ["Upper Chest"], 3), // light, yesterday: 1 point (an old name for Chest)
    session("2026-10-11", ["Chest"], 8) // last Sunday: outside the week
  ];
  assert.deepEqual(loadOf(sessions, "Chest", TODAY), { points: 4, soreness: 1.5, readyIn: 2 });
  assert.deepEqual(loadOf(sessions, "Lats", TODAY), { points: 0, soreness: 0, readyIn: 0 });
});

test("each muscle is due, recovering or covered", () => {
  const sessions = [
    session("2026-10-14", ["Chest"], 8), // 3 points, recovered
    session("2026-10-17", ["Chest"], 2), // +1: at target
    session("2026-10-17", ["Lats"], 8) // hard yesterday: 3 days to go
  ];
  const week = weekStatus(sessions, TODAY);
  assert.deepEqual(week.covered.map((item) => item.muscle), ["Chest"]);
  assert.deepEqual(week.recovering.map((item) => [item.muscle, item.readyIn]), [["Lats", 3]]);
  assert.equal(week.due.length, 16); // the other 16 tracked muscles, none trained
});

test("RPE 1-3 is light, 4-6 medium, 7-10 hard", () => {
  assert.equal(intensityOf(session(TODAY, ["Lats"], 3), "Lats"), "light");
  assert.equal(intensityOf(session(TODAY, ["Lats"], 4), "Lats"), "medium");
  assert.equal(intensityOf(session(TODAY, ["Lats"], 7), "Lats"), "hard");
});

test("light work recovers in a day, medium in two", () => {
  assert.equal(loadOf([session("2026-10-17", ["Lats"], 3)], "Lats", TODAY).readyIn, 0);
  assert.equal(loadOf([session("2026-10-17", ["Lats"], 5)], "Lats", TODAY).readyIn, 1);
});

test("suggests the day type with the most fresh, due muscles", () => {
  // Push 2 days ago and legs 3 days ago: neither due. Back never logged.
  const sessions = [session("2026-10-16", ["Chest", "Shoulders", "Triceps"], 8), session("2026-10-15", ["Legs"], 8)];
  const next = suggestNext(sessions, TODAY);
  assert.equal(next.pick?.name, "Pull day");
  assert.ok(next.pick?.work.some((item) => item.muscle === "Lats" && item.intensity === "hard"));
  assert.deepEqual(next.after, ["Leg day", "Push day"]);
});

test("a muscle is due 4 days after its last medium or hard work; light work isn't a hit", () => {
  const sessions = [session("2026-10-14", ["Legs"], 5), session("2026-10-16", ["Chest", "Back", "Shoulders", "Arms"], 8)];
  assert.equal(suggestNext(sessions, TODAY).pick?.name, "Leg day");
  assert.equal(suggestNext([...sessions, session("2026-10-17", ["Legs"], 2)], TODAY).pick?.name, "Leg day");
});

test("readiness: an easy day is nothing hard with legs last; a rest day has no pick", () => {
  // Legs most overdue, push and pull due too.
  const sessions = [session("2026-10-08", ["Legs"], 8), session("2026-10-13", ["Chest", "Shoulders", "Triceps", "Back", "Biceps"], 8)];
  assert.equal(suggestNext(sessions, TODAY).pick?.name, "Leg day");
  const easy = suggestNext(sessions, TODAY, [], undefined, null, { level: "easy", reasons: ["recovery red (20)"] });
  assert.notEqual(easy.pick?.name, "Leg day");
  assert.ok(easy.pick?.work.every((item) => item.intensity !== "hard"));
  assert.match(easy.readiness!.note, /^Recovery red \(20\): nothing hard/);
  const rest = suggestNext(sessions, TODAY, [], undefined, null, { level: "rest", reasons: ["recovery red (20)", "4 drinks last night"] });
  assert.equal(rest.pick, null);
  assert.deepEqual(rest.alternatives, []);
  assert.equal(rest.readiness?.rest, true);
  // Only legs due: an easy day still trains them, at medium.
  const legsOnly = [session("2026-10-08", ["Legs"], 8), session("2026-10-16", ["Chest", "Back", "Shoulders", "Arms", "Core"], 8)];
  assert.equal(suggestNext(legsOnly, TODAY, [], undefined, null, { level: "easy", reasons: ["x"] }).pick?.name, "Leg day");
});

test("not a strict split: an arm day when only arms are due", () => {
  const sessions = [
    session("2026-10-15", ["Chest", "Front Delts", "Side Delts", "Rear Delts", "Lats", "Upper Back", "Traps", "Lower Back", "Legs", "Core"], 5),
    session("2026-10-07", ["Arms"], 8)
  ];
  assert.equal(suggestNext(sessions, TODAY).pick?.name, "Arm day");
});

test("nothing fresh and due: rest or active recovery", () => {
  const all: TrainedSession["muscleGroups"] = ["Chest", "Back", "Shoulders", "Arms", "Legs", "Core"];
  assert.equal(suggestNext([session("2026-10-17", all, 5)], TODAY).pick, null);
});

test("at most one hard day per muscle a week: the next one is medium", () => {
  // Hard legs 5 days ago: fresh and due, but this week's second leg day is medium.
  const sessions = [session("2026-10-13", ["Legs"], 8), session("2026-10-17", ["Chest", "Back", "Shoulders", "Arms"], 5)];
  const pick = suggestNext(sessions, TODAY).pick!;
  assert.equal(pick.name, "Leg day");
  assert.ok(pick.work.filter((item) => item.muscle === "Quads").every((item) => item.intensity === "medium"));
});

test("shoulder rule: the day after hard rear delts, upper body is medium", () => {
  // Muscle-level logging counts: "rear delts hard" yesterday. Legs aren't due.
  const sessions = [session("2026-10-17", ["Rear Delts"], 5, { "Rear Delts": "hard" }), session("2026-10-16", ["Legs"], 5)];
  const pick = suggestNext(sessions, TODAY).pick!;
  assert.notEqual(pick.name, "Leg day");
  assert.ok(pick.work.every((item) => item.intensity !== "hard"));
  assert.equal(pick.heldBy?.id, "shoulder-joint");
});

test("at most 2 hard days in a row; the third is medium", () => {
  const sessions = [session("2026-10-16", ["Legs"], 8), session("2026-10-17", ["Calves"], 8)];
  const pick = suggestNext(sessions, TODAY).pick!;
  assert.ok(pick.work.every((item) => item.intensity !== "hard"));
  assert.equal(pick.heldBy?.id, "hard-streak");
});

test("an accessory comes from fresh, due muscles outside the day", () => {
  const sessions = [session("2026-10-15", ["Legs"], 8), session("2026-10-16", ["Back", "Arms"], 8)];
  const pick = suggestNext(sessions, TODAY).pick!;
  assert.equal(pick.name, "Push day");
  assert.ok(pick.accessory.length > 0);
  assert.ok(pick.accessory.every((muscle) => !["Chest", "Front Delts", "Side Delts", "Triceps"].includes(muscle)));
});

test("workout types roll up into strength, cardio, mobility and sport", () => {
  assert.equal(activityCategoryOf("strength"), "strength");
  assert.equal(activityCategoryOf("run"), "cardio");
  assert.equal(activityCategoryOf("yoga"), "mobility");
  assert.equal(activityCategoryOf("pilates"), "mobility");
  assert.equal(activityCategoryOf("sport"), "sport");
});

test("ignored watch workouts are never matched", () => {
  const workout = {
    id: "w1",
    day: TODAY,
    startedAt: `${TODAY}T07:00`,
    endedAt: `${TODAY}T07:01`,
    type: "WEIGHTS",
    name: "Weights",
    activeMinutes: 1,
    avgHr: 90,
    calories: 5,
    sessionId: null,
    mergedIds: [],
    ignored: false
  };
  const query = { date: TODAY, workoutType: "strength" as const, timeHint: null, loggedAt: `${TODAY}T09:00` };
  assert.equal(chooseMatch(query, [workout]).status, "matched");
  assert.equal(chooseMatch(query, [{ ...workout, ignored: true }]).status, "none");
});

test("muscles decide the kind of training when the type doesn't", () => {
  const kinds = activityCategoriesOf;
  assert.deepEqual(kinds("other", ["Mobility"]), ["mobility"]); // a stretching session
  assert.deepEqual(kinds("strength", ["Mobility"]), ["mobility"]); // core training that was really stretching
  assert.deepEqual(kinds("strength", ["Chest", "Mobility"]), ["strength", "mobility"]);
  assert.deepEqual(kinds("class", ["Cardio"]), ["cardio"]);
  assert.deepEqual(kinds("other", ["Lower Back"]), ["strength"]);
  assert.deepEqual(kinds("yoga", ["Mobility"]), ["mobility"]);
  assert.deepEqual(kinds("pilates", ["Core"]), ["mobility"]);
  assert.deepEqual(kinds("class", []), ["cardio"]); // no muscles: the type decides
  assert.deepEqual(kinds("other", ["Cardio", "Upper Abs", "Lower Abs"]), ["core", "cardio"]); // abs and cardio: core, not strength
  assert.deepEqual(kinds("strength", ["Upper Abs", "Obliques"]), ["core"]);
  assert.deepEqual(kinds("strength", ["Chest", "Upper Abs"]), ["strength", "core"]); // a lift with abs is strength, and core too
  assert.deepEqual(kinds("strength", ["Cardio", "Core", "Back"]), ["strength", "core", "cardio"]); // "Back + Core + Cardio"
  assert.deepEqual(kinds("sport", ["Back", "Obliques", "Cardio"]), ["sport", "cardio"]); // golf's obliques aren't a core session
});

test("old names count as today's: Mid Chest is Chest", () => {
  const sessions = [session("2026-10-17", ["Mid Chest"], 3)];
  assert.equal(loadOf(sessions, "Chest", TODAY).points, 1);
  assert.deepEqual(currentMuscles(["Upper Chest", "Mid Chest", "Lats"], { "Mid Chest": "hard" }), {
    muscleGroups: ["Chest", "Lats"],
    muscleIntensity: { Chest: "hard" }
  });
});

test("Traps are their own muscle, apart from Upper Back", () => {
  const sessions = [session("2026-10-17", ["Traps"], 8)];
  assert.equal(loadOf(sessions, "Traps", TODAY).points, 3);
  assert.equal(loadOf(sessions, "Upper Back", TODAY).points, 0);
  assert.equal(loadOf([session("2026-10-17", ["Back"], 8)], "Traps", TODAY).points, 3);
});

test("a group's day averages its muscles: one medium delt is a light shoulder day", () => {
  assert.equal(groupDayIntensity([session(TODAY, ["Side Delts"], 5)], "Shoulders"), "light");
  assert.equal(groupDayIntensity([session(TODAY, ["Side Delts", "Rear Delts"], 8)], "Shoulders"), "medium");
  assert.equal(groupDayIntensity([session(TODAY, ["Shoulders"], 5)], "Shoulders"), "medium");
  assert.equal(groupDayIntensity([session(TODAY, ["Shoulders"], 8)], "Shoulders"), "hard");
  assert.equal(groupDayIntensity([session(TODAY, ["Chest"], 8)], "Chest"), "hard");
  assert.equal(groupDayIntensity([session(TODAY, ["Chest"], 8)], "Shoulders"), undefined);
  // Two sessions the same day: each muscle takes its hardest.
  const day = [session(TODAY, ["Front Delts"], 8), session(TODAY, ["Front Delts", "Side Delts"], 5)];
  assert.equal(groupDayIntensity(day, "Shoulders"), "medium");
});

const sore = (date: string, muscle: string, level: number): SorenessReport => ({ id: `${date}-${muscle}`, date, muscle, level });

test("workouts set soreness and it fades: very sore is fresh in 4 days, sore in 2", () => {
  const hard = [session("2026-10-14", ["Quads"], 8)];
  assert.deepEqual([18, 17, 16, 15, 14].map((day) => loadOf(hard, "Quads", `2026-10-${String(day).padStart(2, "0")}`).readyIn), [0, 1, 2, 3, 4]);
  const medium = [session("2026-10-16", ["Quads"], 5)];
  assert.equal(loadOf(medium, "Quads", TODAY).readyIn, 0);
  assert.equal(loadOf(medium, "Quads", "2026-10-17").readyIn, 1);
});

test("the owner's soreness wins: sore holds a muscle back, fresh makes it ready", () => {
  const sessions = [session("2026-10-15", ["Quads"], 5)]; // medium, 3 days ago: fresh, 2 points
  assert.deepEqual(loadOf(sessions, "Quads", TODAY), { points: 2, soreness: 0, readyIn: 0 });
  assert.deepEqual(loadOf(sessions, "Quads", TODAY, [sore(TODAY, "Quads", 2)]), { points: 2, soreness: 2, readyIn: 3 });
  // Marked sore tonight: still out tomorrow.
  assert.equal(loadOf(sessions, "Quads", "2026-10-19", [sore(TODAY, "Quads", 2)]).soreness, 2);
  // His level holds through the next day, then fades.
  assert.equal(loadOf(sessions, "Quads", TODAY, [sore("2026-10-17", "Quads", 3)]).soreness, 3);
  assert.equal(loadOf(sessions, "Quads", TODAY, [sore("2026-10-16", "Quads", 3)]).soreness, 2.25);
  // Hard yesterday, but he says it feels fresh.
  const hard = [session("2026-10-17", ["Quads"], 8)];
  assert.equal(loadOf(hard, "Quads", TODAY).readyIn, 3);
  assert.equal(loadOf(hard, "Quads", TODAY, [sore(TODAY, "Quads", 0)]).readyIn, 0);
});

test("a muscle's week: due when ready and short, recovering when not, covered at 4", () => {
  const sessions = [session("2026-10-17", ["Lats"], 8), session("2026-10-14", ["Biceps"], 5), session("2026-10-16", ["Biceps"], 5)];
  assert.equal(muscleWeekOf(sessions, [], "Lats", TODAY).bucket, "recovering");
  assert.equal(muscleWeekOf(sessions, [], "Biceps", TODAY).bucket, "covered");
  assert.equal(muscleWeekOf(sessions, [], "Traps", TODAY).bucket, "due");
  assert.equal(muscleWeekOf(sessions, [sore(TODAY, "Traps", 1)], "Traps", TODAY).bucket, "recovering");
  const lats = muscleWeekOf(sessions, [], "Lats", TODAY);
  assert.deepEqual([lats.points, lats.readyIn, lats.hits.length], [3, 3, 1]);
});

test("sore muscles are out: light blood-flow only, even long after the workout", () => {
  // Legs trained 6 days ago but he says they're still sore.
  const sessions = [session("2026-10-12", ["Legs"], 8), session("2026-10-17", ["Chest", "Back", "Shoulders", "Arms"], 5)];
  const reports = ["Quads", "Hamstrings", "Glutes"].map((muscle) => sore(TODAY, muscle, 2));
  const next = suggestNext(sessions, TODAY, reports);
  assert.deepEqual(next.out.filter((item) => item.level >= 2).map((item) => item.muscle).sort(), ["Glutes", "Hamstrings", "Quads"]);
  assert.ok(!next.pick?.work.some((item) => item.muscle === "Quads"));
});

test("a muscle marked even slightly sore is out of Next up", () => {
  // Nothing trained lately: Side Delts would be due, but he says they're slightly sore.
  const next = suggestNext([], TODAY, [sore(TODAY, "Side Delts", 1)]);
  assert.deepEqual(next.out.map((item) => item.muscle), ["Side Delts"]);
  assert.ok(!next.fresh.some((item) => item.muscle === "Side Delts"));
  assert.ok(!next.pick?.work.some((item) => item.muscle === "Side Delts"));
  // Marked yesterday, it holds through today too.
  assert.ok(!suggestNext([], TODAY, [sore("2026-10-17", "Side Delts", 1)]).pick?.work.some((item) => item.muscle === "Side Delts"));
});

test("the split counts a workout for every kind it includes, against 4/2/2", () => {
  const split = splitOf([
    activityCategoriesOf("strength", ["Chest", "Mobility"]), // strength + mobility
    activityCategoriesOf("strength", ["Legs"]),
    activityCategoriesOf("run", ["Cardio"]),
    activityCategoriesOf("sport")
  ]);
  assert.deepEqual(
    split.map((entry) => [entry.kind, entry.count, entry.target]),
    [
      ["strength", 2, 4],
      ["core", 0, 3],
      ["cardio", 1, 2],
      ["mobility", 1, 2],
      ["sport", 1, null]
    ]
  );
});

test("a mark and a workout: the same day the higher wins, a later day the newest decides", () => {
  // Marked sore, then a hard session the same day: very sore.
  assert.equal(loadOf([session(TODAY, ["Quads"], 8)], "Quads", TODAY, [sore(TODAY, "Quads", 2)]).soreness, 3);
  // Marked sore, then hard the next day: very sore.
  assert.equal(loadOf([session(TODAY, ["Quads"], 8)], "Quads", TODAY, [sore("2026-10-17", "Quads", 2)]).soreness, 3);
  // Hard yesterday, sore today: his mark replaces it.
  assert.equal(loadOf([session("2026-10-17", ["Quads"], 8)], "Quads", TODAY, [sore(TODAY, "Quads", 2)]).soreness, 2);
  // Very sore marked on a light day stays very sore.
  assert.equal(loadOf([session(TODAY, ["Quads"], 3)], "Quads", TODAY, [sore(TODAY, "Quads", 3)]).soreness, 3);
});

test("no back the day after forearms", () => {
  // Pull and legs equally overdue; forearms yesterday rules out back.
  const old = [session("2026-10-11", ["Back", "Biceps", "Legs"], 8), session("2026-10-15", ["Chest", "Shoulders", "Triceps"], 8)];
  const next = suggestNext([...old, session("2026-10-17", ["Forearms"], 3)], TODAY);
  assert.equal(next.pick?.name, "Leg day");
  assert.deepEqual(next.out.filter((item) => item.because).map((item) => `${item.muscle} · ${item.because}`), [
    "Lats · after forearms",
    "Upper Back · after forearms",
    "Traps · after forearms"
  ]);
  assert.ok(!next.fresh.some((item) => ["Lats", "Upper Back", "Traps"].includes(item.muscle)));
  assert.ok(!next.pick?.accessory.some((muscle) => ["Lats", "Upper Back", "Traps"].includes(muscle)));
  assert.ok(suggestNext(old, TODAY).out.every((item) => !item.because));
});

test("no back the day after biceps, no chest the day after triceps", () => {
  const old = [session("2026-10-11", ["Back", "Biceps", "Legs"], 8), session("2026-10-11", ["Chest", "Shoulders", "Triceps"], 8)];
  const tagged = (sessions: TrainedSession[]) =>
    suggestNext(sessions, TODAY).out.filter((item) => item.because).map((item) => `${item.muscle} · ${item.because}`);
  assert.deepEqual(tagged([...old, session("2026-10-17", ["Biceps"], 3)]), [
    "Lats · after biceps",
    "Upper Back · after biceps",
    "Traps · after biceps"
  ]);
  assert.deepEqual(tagged([...old, session("2026-10-17", ["Triceps"], 3)]), ["Chest · after triceps"]);
});

test("weekly points reset on Monday; readiness doesn't", () => {
  // Hard chest on Sunday: on Monday it's a new week (0 points) but still recovering.
  const sessions = [session("2026-10-18", ["Chest"], 8)];
  const monday = loadOf(sessions, "Chest", "2026-10-19");
  assert.equal(monday.points, 0);
  assert.ok(monday.readyIn > 0);
  assert.equal(muscleWeekOf(sessions, [], "Chest", "2026-10-19").bucket, "recovering");
  // Same Sunday: the session counts.
  assert.equal(loadOf(sessions, "Chest", "2026-10-18").points, 3);
});

test("the week starts on Monday", () => {
  assert.equal(weekStartOf("2026-11-01"), "2026-10-26"); // a Sunday
  assert.equal(weekStartOf("2026-10-26"), "2026-10-26"); // a Monday
  assert.equal(weekStartOf("2026-10-29"), "2026-10-26");
});

test("zone goals parse to whole minutes in range; bad values keep the default", async () => {
  const { parseZoneGoals } = await import("../lib/goals");
  assert.deepEqual(parseZoneGoals({ zoneModerateMin: "120", zoneVigorousMin: 60.4, zonePeakMin: 0 }), { zoneModerateMin: 120, zoneVigorousMin: 60, zonePeakMin: 0 });
  assert.deepEqual(parseZoneGoals({ zoneModerateMin: -5, zoneVigorousMin: 5000, zonePeakMin: "" }), { zoneModerateMin: 150, zoneVigorousMin: 75, zonePeakMin: 10 });
});
