// Exercises, top sets and goals (docs/exercises.md): storage and the chat
// tools. The chat manages the exercise list (create, change, merge, delete)
// and logs top sets and goals against it, each as a card saved on Save.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import type { Pool } from "pg";
import { z } from "zod";
import {
  EXERCISE_MEASURES,
  bestOf,
  checkMeasure,
  goalProgress,
  prsOf,
  setLine,
  type Exercise,
  type ExerciseFields,
  type ExerciseGoal,
  type ExerciseGoalInput,
  type TopSet,
  type TopSetInput
} from "./exercises-core";
import { TRACKED_MUSCLES, type TrackedMuscle } from "./workouts";

export * from "./exercises-core";

type Queryable = Pick<Pool, "query">;

// ---------- Drafts ----------

// A change to the exercise list. `before` is the exercise as it was when
// drafted (update, merge, delete), `into` the one a merge goes into.
export type ExerciseDraft = {
  type: "exercise";
  id: string;
  action: "create" | "update" | "merge" | "delete";
  exercise_id: string | null;
  fields: ExerciseFields | null; // create and update: the whole exercise
  before: ExerciseFields | null;
  into: { id: string; name: string } | null;
  history: { sets: number; goals: number }; // what a merge moves or a delete keeps
  saved_id: string | null;
  discarded?: boolean;
};

// One top set: for a listed exercise, or a new one created when it's saved.
export type TopSetDraft = {
  type: "top_set";
  id: string;
  exercise_id: string | null;
  new_exercise: ExerciseFields | null;
  exercise_name: string;
  set: Omit<TopSetInput, "exerciseId">;
  edits: string | null; // a saved top set this replaces
  remove: boolean; // delete the saved top set in `edits`
  prs: string[];
  saved_id: string | null;
  discarded?: boolean;
};

// A goal for one exercise: new, changed (goal_id) or dropped.
export type ExerciseGoalDraft = {
  type: "exercise_goal";
  id: string;
  exercise_id: string | null;
  new_exercise: ExerciseFields | null;
  exercise_name: string;
  goal_id: string | null;
  goal: Omit<ExerciseGoalInput, "exerciseId">;
  status: "active" | "dropped";
  progress: string | null;
  saved_id: string | null;
  discarded?: boolean;
};

// ---------- Storage ----------

const EXERCISE_SELECT = `id::text, name, aliases, measure, primary_muscles as "primary", secondary_muscles as "secondary",
  notes, status, merged_into::text as "mergedInto"`;
const SET_SELECT = `id::text, exercise_id::text as "exerciseId", to_char(entry_date, 'YYYY-MM-DD') as date,
  weight_lb::float as "weightLb", reps, sets, seconds, note`;
const GOAL_SELECT = `id::text, exercise_id::text as "exerciseId", weight_lb::float as "weightLb", reps, sets, seconds, status,
  to_char(created_at, 'YYYY-MM-DD') as "createdAt"`;

export async function listExercises(db: Queryable, userName: string, includeArchived = false) {
  const { rows } = await db.query<Exercise>(
    `select ${EXERCISE_SELECT} from public.exercises where user_name = $1 and ($2 or status = 'active') order by lower(name)`,
    [userName, includeArchived]
  );
  return rows;
}

export async function listTopSets(db: Queryable, userName: string, exerciseId: string | null = null) {
  const { rows } = await db.query<TopSet>(
    `select ${SET_SELECT} from public.top_sets where user_name = $1 and ($2::uuid is null or exercise_id = $2::uuid) order by entry_date, created_at`,
    [userName, exerciseId]
  );
  return rows;
}

export async function listExerciseGoals(db: Queryable, userName: string, includeDropped = false) {
  const { rows } = await db.query<ExerciseGoal>(
    `select ${GOAL_SELECT} from public.exercise_goals where user_name = $1 and ($2 or status = 'active') order by created_at`,
    [userName, includeDropped]
  );
  return rows;
}

async function insertExercise(db: Queryable, userName: string, fields: ExerciseFields) {
  const { rows } = await db.query<{ id: string }>(
    `
    insert into public.exercises (user_name, name, aliases, measure, primary_muscles, secondary_muscles, notes)
    values ($1, $2, $3::text[], $4, $5::text[], $6::text[], $7)
    returning id::text
    `,
    [userName, fields.name.trim(), fields.aliases, fields.measure, fields.primary, fields.secondary, fields.notes]
  );
  return rows[0].id;
}

// The listed exercise of that name, or a new one: two cards from one reply
// (a top set and a goal for a new lift) end up on the same exercise.
async function ensureExercise(db: Queryable, userName: string, id: string | null, fields: ExerciseFields | null) {
  if (id) return id;
  if (!fields) throw new Error("No exercise on this card.");
  const { rows } = await db.query<{ id: string }>(
    `select id::text from public.exercises where user_name = $1 and status = 'active' and lower(name) = lower($2)`,
    [userName, fields.name.trim()]
  );
  return rows[0]?.id ?? (await insertExercise(db, userName, fields));
}

async function activeExercise(db: Queryable, userName: string, id: string) {
  const { rows } = await db.query<Exercise>(`select ${EXERCISE_SELECT} from public.exercises where id = $1::uuid and user_name = $2`, [id, userName]);
  if (!rows[0] || rows[0].status !== "active") throw new Error("That exercise is no longer on the list.");
  return rows[0];
}

export async function saveExerciseDraft(db: Queryable, userName: string, draft: ExerciseDraft) {
  if (draft.action === "create") {
    const { rows } = await db.query(`select 1 from public.exercises where user_name = $1 and status = 'active' and lower(name) = lower($2)`, [
      userName,
      draft.fields!.name.trim()
    ]);
    if (rows.length) throw new Error(`${draft.fields!.name} is already on the list.`);
    return insertExercise(db, userName, draft.fields!);
  }
  const current = await activeExercise(db, userName, draft.exercise_id!);
  if (draft.action === "update") {
    const fields = draft.fields!;
    await db.query(
      `
      update public.exercises
      set name = $3, aliases = $4::text[], measure = $5, primary_muscles = $6::text[], secondary_muscles = $7::text[], notes = $8, updated_at = now()
      where id = $1::uuid and user_name = $2
      `,
      [current.id, userName, fields.name.trim(), fields.aliases, fields.measure, fields.primary, fields.secondary, fields.notes]
    );
    return current.id;
  }
  if (draft.action === "merge") {
    const into = await activeExercise(db, userName, draft.into!.id);
    await db.query(`update public.top_sets set exercise_id = $3::uuid where exercise_id = $1::uuid and user_name = $2`, [current.id, userName, into.id]);
    await db.query(`update public.exercise_goals set exercise_id = $3::uuid where exercise_id = $1::uuid and user_name = $2`, [current.id, userName, into.id]);
    const aliases = mergedAliases(into, current);
    await db.query(`update public.exercises set aliases = $3::text[], updated_at = now() where id = $1::uuid and user_name = $2`, [into.id, userName, aliases]);
    await db.query(
      `update public.exercises set status = 'archived', merged_into = $3::uuid, updated_at = now() where id = $1::uuid and user_name = $2`,
      [current.id, userName, into.id]
    );
    return into.id;
  }
  // Delete: archived when it has history, so nothing logged is lost.
  const { rows } = await db.query<{ count: number }>(
    `select (select count(*) from public.top_sets where exercise_id = $1::uuid) + (select count(*) from public.exercise_goals where exercise_id = $1::uuid) as count`,
    [current.id]
  );
  if (Number(rows[0].count) > 0) {
    await db.query(`update public.exercises set status = 'archived', updated_at = now() where id = $1::uuid and user_name = $2`, [current.id, userName]);
  } else {
    await db.query(`delete from public.exercises where id = $1::uuid and user_name = $2`, [current.id, userName]);
  }
  return current.id;
}

// The aliases an exercise keeps after another is merged into it: its own,
// the other's name and aliases, without repeats or its own name.
export function mergedAliases(into: Pick<Exercise, "name" | "aliases">, from: Pick<Exercise, "name" | "aliases">) {
  const seen = new Set([into.name.trim().toLowerCase()]);
  return [...into.aliases, from.name, ...from.aliases].filter((alias) => {
    const key = alias.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function saveTopSetDraft(db: Queryable, userName: string, draft: TopSetDraft) {
  if (draft.edits) {
    const { rowCount } = draft.remove
      ? await db.query(`delete from public.top_sets where id = $1::uuid and user_name = $2`, [draft.edits, userName])
      : await db.query(
          `
          update public.top_sets set entry_date = $3::date, weight_lb = $4, reps = $5, sets = $6, seconds = $7, note = $8
          where id = $1::uuid and user_name = $2
          `,
          [draft.edits, userName, draft.set.date, draft.set.weightLb, draft.set.reps, draft.set.sets, draft.set.seconds, draft.set.note]
        );
    if (!rowCount) throw new Error("That top set no longer exists.");
    return draft.edits;
  }
  const exerciseId = await ensureExercise(db, userName, draft.exercise_id, draft.new_exercise);
  const { rows } = await db.query<{ id: string }>(
    `
    insert into public.top_sets (user_name, exercise_id, entry_date, weight_lb, reps, sets, seconds, note)
    values ($1, $2::uuid, $3::date, $4, $5, $6, $7, $8)
    returning id::text
    `,
    [userName, exerciseId, draft.set.date, draft.set.weightLb, draft.set.reps, draft.set.sets, draft.set.seconds, draft.set.note]
  );
  return rows[0].id;
}

export async function saveExerciseGoalDraft(db: Queryable, userName: string, draft: ExerciseGoalDraft) {
  if (draft.goal_id) {
    const { rowCount } = await db.query(
      `
      update public.exercise_goals
      set weight_lb = $3, reps = $4, sets = $5, seconds = $6, status = $7,
        resolved_at = case when $7 = 'dropped' then coalesce(resolved_at, now()) else null end
      where id = $1::uuid and user_name = $2
      `,
      [draft.goal_id, userName, draft.goal.weightLb, draft.goal.reps, draft.goal.sets, draft.goal.seconds, draft.status]
    );
    if (!rowCount) throw new Error("That goal no longer exists.");
    return draft.goal_id;
  }
  const exerciseId = await ensureExercise(db, userName, draft.exercise_id, draft.new_exercise);
  const { rows } = await db.query<{ id: string }>(
    `
    insert into public.exercise_goals (user_name, exercise_id, weight_lb, reps, sets, seconds)
    values ($1, $2::uuid, $3, $4, $5, $6)
    returning id::text
    `,
    [userName, exerciseId, draft.goal.weightLb, draft.goal.reps, draft.goal.sets, draft.goal.seconds]
  );
  return rows[0].id;
}

// Drop a goal (the Memories page's "Drop goal"); false when it's gone.
export async function dropExerciseGoal(db: Queryable, userName: string, goalId: string) {
  const { rowCount } = await db.query(
    `update public.exercise_goals set status = 'dropped', resolved_at = coalesce(resolved_at, now()) where id = $1::uuid and user_name = $2`,
    [goalId, userName]
  );
  return (rowCount ?? 0) > 0;
}

// ---------- Chat tools ----------

export const EXERCISE_TOOLS = ["list_exercises", "draft_exercise", "draft_top_set", "draft_exercise_goal"];

export const EXERCISE_PROMPT = `## Exercises, top sets and goals
- The exercise list (list_exercises) is the source of truth for their lifts and holds: each has a name, other names they use (aliases), how it's measured (weight_reps, reps for bodyweight, hold for timed), and its main and secondary muscles by the body map's names. You manage it with draft_exercise: create, update (the whole exercise), merge (two entries for the same lift: the one merged away moves its top sets and goals over and becomes an alias) and delete (archived when it has history). Each is a card they save.
- Before logging anything, call list_exercises and match what they said to an entry by name or alias ("squats" is Back Squat). Ask only when it's truly unclear (front or back squat?). When it's new, pass new_exercise on the top set or goal (name in plain title case, measure, muscles) and it's created when they save; don't make a separate exercise card for it.
- Top sets: when they mention a notable set, a PR or a timed hold ("hit 275x3 on squat", "3 dead hangs of 30 seconds"), call draft_top_set, one per exercise, with sets counting the sets done at that weight and reps. Only what they say they did; never every set of a workout unless they list them. The result says whether it's a PR; mention it briefly when it is. The workout session itself is still draft_workout when they're logging it. To fix or remove a saved one, draft_top_set with edits (and remove) set to its id from list_exercises.
- Goals: when they want to reach a number on an exercise ("squat 300", "3 dead hangs of 30 seconds"), call draft_exercise_goal. To change one, or drop it when they give it up, pass goal_id. A goal is reached when a top set matches it; the app works that out. Weight goals stay memories.
- Muscles for an exercise are where it's felt and what it trains, as a coach would list them: main muscles first (Back Squat: Quads and Glutes; Hamstrings, Lower Back and Adductors secondary). Muscle points for the week still come from the logged workout, not from top sets.`;

const muscle = z.enum(TRACKED_MUSCLES as unknown as [TrackedMuscle, ...TrackedMuscle[]]);
const exerciseShape = z.object({
  name: z.string().min(2).max(60).describe("Plain title case: \"Back Squat\"."),
  aliases: z.array(z.string().min(1).max(60)).max(10).describe("Other names they use for it."),
  measure: z.enum(EXERCISE_MEASURES),
  primary: z.array(muscle).min(1).max(4).describe("Main muscles, by the body map's names."),
  secondary: z.array(muscle).max(6),
  notes: z.string().max(200).nullable()
});

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local date, YYYY-MM-DD.");

type DraftSlot = { id: string } | { error: string };

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

function errorText(message: string) {
  return { ...text(message), isError: true };
}

const cleanFields = (fields: z.infer<typeof exerciseShape>): ExerciseFields => ({
  name: fields.name.trim(),
  aliases: [...new Set(fields.aliases.map((alias) => alias.trim()).filter(Boolean))],
  measure: fields.measure,
  primary: [...new Set(fields.primary)],
  secondary: [...new Set(fields.secondary)].filter((name) => !fields.primary.includes(name)),
  notes: fields.notes?.trim() || null
});

const fieldsOf = (exercise: Exercise): ExerciseFields => ({
  name: exercise.name,
  aliases: exercise.aliases,
  measure: exercise.measure,
  primary: exercise.primary,
  secondary: exercise.secondary,
  notes: exercise.notes
});

export function exerciseTools(context: {
  db: Pool;
  userName: string;
  checkDate: (date: string | undefined) => { error: string } | { date: string };
  resolveDraftId: (replaces: string | undefined) => DraftSlot;
  putDraft: (draft: ExerciseDraft | TopSetDraft | ExerciseGoalDraft) => void;
}) {
  const { db, userName, checkDate, resolveDraftId, putDraft } = context;

  // The listed exercise by id, or the one a new_exercise would become.
  type Target = { exercise: Exercise | null; fields: ExerciseFields; isNew: boolean } | { error: string };
  async function target(exerciseId: string | null, newExercise: z.infer<typeof exerciseShape> | null): Promise<Target> {
    const exercises = await listExercises(db, userName);
    if (exerciseId) {
      const exercise = exercises.find((item) => item.id === exerciseId);
      return exercise ? { exercise, fields: fieldsOf(exercise), isNew: false } : { error: `No listed exercise with id ${exerciseId}. Call list_exercises.` };
    }
    if (!newExercise) return { error: "Give exercise_id from list_exercises, or new_exercise for one that isn't listed." };
    const fields = cleanFields(newExercise);
    const existing = exercises.find((item) => [item.name, ...item.aliases].some((name) => name.toLowerCase() === fields.name.toLowerCase()));
    if (existing) return { error: `${fields.name} is already listed as ${existing.name} (id ${existing.id}): use exercise_id.` };
    return { exercise: null, fields, isNew: true };
  }

  const listExercisesTool = tool(
    "list_exercises",
    "Their exercise list: each exercise's id, names, measure, muscles, best set and estimated max, goals with progress, and top sets (with ids) oldest first.",
    { include_archived: z.boolean().describe("Also archived and merged exercises.") },
    async (args) => {
      const [exercises, sets, goals] = await Promise.all([
        listExercises(db, userName, args.include_archived),
        listTopSets(db, userName),
        listExerciseGoals(db, userName)
      ]);
      if (!exercises.length) return text("The exercise list is empty: exercises are added as they come up.");
      return text(
        exercises.map((exercise) => {
          const own = sets.filter((item) => item.exerciseId === exercise.id);
          const best = bestOf(own);
          return {
            id: exercise.id,
            name: exercise.name,
            aliases: exercise.aliases,
            measure: exercise.measure,
            primary: exercise.primary,
            secondary: exercise.secondary,
            ...(exercise.notes ? { notes: exercise.notes } : {}),
            ...(exercise.status === "archived" ? { archived: true, merged_into: exercise.mergedInto } : {}),
            best: best ? `${best.line} on ${best.date}${best.estimatedMax ? ` (est. max ${best.estimatedMax})` : ""}` : null,
            goals: goals
              .filter((goal) => goal.exerciseId === exercise.id)
              .map((goal) => ({ id: goal.id, goal: setLine(goal), progress: goalProgress(goal, own).line })),
            top_sets: own.map((item) => `${item.date}: ${setLine(item)}${item.note ? ` (${item.note})` : ""} (id ${item.id})`)
          };
        })
      );
    },
    { annotations: { readOnlyHint: true } }
  );

  const draftExercise = tool(
    "draft_exercise",
    "Change the exercise list: create, update, merge or delete one exercise, as a card saved on Save.",
    {
      action: z.enum(["create", "update", "merge", "delete"]),
      exercise_id: z.string().nullable().describe("The listed exercise to update, merge away or delete; null to create."),
      exercise: exerciseShape.nullable().describe("Create and update: the whole exercise. Null for merge and delete."),
      merge_into: z.string().nullable().describe("Merge: the listed exercise it goes into."),
      replaces: z.string().optional().describe("Id of an open draft this revises.")
    },
    async (args) => {
      const slot = resolveDraftId(args.replaces);
      if ("error" in slot) return errorText(slot.error);
      const exercises = await listExercises(db, userName);
      const current = args.exercise_id ? exercises.find((item) => item.id === args.exercise_id) : null;
      if (args.action !== "create" && !current) return errorText("Give the exercise_id of a listed exercise (list_exercises).");
      const fields = args.exercise ? cleanFields(args.exercise) : null;
      if ((args.action === "create" || args.action === "update") && !fields) return errorText("Give the whole exercise.");
      if (fields) {
        const clash = exercises.find((item) => item.id !== args.exercise_id && item.name.toLowerCase() === fields.name.toLowerCase());
        if (clash) return errorText(`${clash.name} is already listed (id ${clash.id}). To combine them, merge.`);
      }
      let into: Exercise | undefined;
      if (args.action === "merge") {
        into = exercises.find((item) => item.id === args.merge_into);
        if (!into || into.id === current!.id) return errorText("merge_into must be another listed exercise.");
        if (into.measure !== current!.measure) return errorText(`${current!.name} and ${into.name} are measured differently, so their sets can't be merged.`);
      }
      const [sets, goals] = current ? await Promise.all([listTopSets(db, userName, current.id), listExerciseGoals(db, userName, true)]) : [[], []];
      const history = { sets: sets.length, goals: goals.filter((goal) => goal.exerciseId === current?.id).length };
      if (args.action === "update" && current && history.sets && fields!.measure !== current.measure) {
        return errorText(`${current.name} has top sets, so its measure can't change. Create a new exercise instead.`);
      }
      putDraft({
        type: "exercise",
        id: slot.id,
        action: args.action,
        exercise_id: current?.id ?? null,
        fields,
        before: current ? fieldsOf(current) : null,
        into: into ? { id: into.id, name: into.name } : null,
        history,
        saved_id: null
      });
      return text({ draft_id: slot.id, ...(args.action === "delete" && history.sets + history.goals ? { note: "It has history, so saving archives it." } : {}) });
    }
  );

  const draftTopSet = tool(
    "draft_top_set",
    "Draft one notable set or hold for one exercise (saved on Save), or fix or remove a saved one. The result says if it's a PR.",
    {
      exercise_id: z.string().nullable().describe("A listed exercise; null with new_exercise for one that isn't listed."),
      new_exercise: exerciseShape.nullable().describe("Only when it isn't listed: created when the card is saved."),
      date: localDate,
      weight_lb: z.number().positive().max(2000).nullable().describe("Null for bodyweight work and unweighted holds."),
      reps: z.number().int().min(1).max(100).nullable().describe("Reps per set; null for a hold."),
      sets: z.number().int().min(1).max(20).describe("Sets done at this weight and reps, or holds of this length."),
      seconds: z.number().int().min(1).max(3600).nullable().describe("A hold's length per set; null for reps."),
      note: z.string().max(200).nullable().describe("Their words when they add something (\"belt, felt easy\")."),
      edits: z.string().nullable().describe("A saved top set's id (list_exercises) to replace; null for a new one."),
      remove: z.boolean().describe("True with edits to delete that top set."),
      replaces: z.string().optional().describe("Id of an open draft this revises.")
    },
    async (args) => {
      const checked = checkDate(args.date);
      if ("error" in checked) return errorText(checked.error);
      const found = await target(args.exercise_id, args.new_exercise);
      if ("error" in found) return errorText(found.error);
      const shape = checkMeasure(found.fields.measure, { weightLb: args.weight_lb, reps: args.reps, seconds: args.seconds });
      if (shape && !args.remove) return errorText(shape);
      if (args.remove && !args.edits) return errorText("remove needs edits: the top set to delete.");
      const slot = resolveDraftId(args.replaces);
      if ("error" in slot) return errorText(slot.error);
      const set = { date: checked.date, weightLb: args.weight_lb, reps: args.reps, sets: args.sets, seconds: args.seconds, note: args.note?.trim() || null };
      const history = found.exercise ? (await listTopSets(db, userName, found.exercise.id)).filter((item) => item.id !== args.edits) : [];
      const prs = args.remove || !found.exercise ? [] : prsOf({ ...set, exerciseId: found.exercise.id }, history);
      putDraft({
        type: "top_set",
        id: slot.id,
        exercise_id: found.exercise?.id ?? null,
        new_exercise: found.isNew ? found.fields : null,
        exercise_name: found.fields.name,
        set,
        edits: args.edits,
        remove: args.remove,
        prs,
        saved_id: null
      });
      return text({
        draft_id: slot.id,
        set: setLine(set),
        pr: prs.length ? prs : null,
        ...(history.length ? {} : { note: "The first top set for this exercise, so nothing to compare with yet." })
      });
    }
  );

  const draftGoal = tool(
    "draft_exercise_goal",
    "Draft a goal for one exercise (saved on Save), or change or drop a saved one.",
    {
      exercise_id: z.string().nullable().describe("A listed exercise; null with new_exercise for one that isn't listed."),
      new_exercise: exerciseShape.nullable().describe("Only when it isn't listed: created when the card is saved."),
      goal_id: z.string().nullable().describe("A saved goal (list_exercises) to change or drop; null for a new one."),
      weight_lb: z.number().positive().max(2000).nullable(),
      reps: z.number().int().min(1).max(100).nullable().describe("Reps per set; null for a hold."),
      sets: z.number().int().min(1).max(20),
      seconds: z.number().int().min(1).max(3600).nullable().describe("A hold's length per set; null for reps."),
      status: z.enum(["active", "dropped"]).describe("active for a new or changed goal; dropped when they give it up."),
      replaces: z.string().optional().describe("Id of an open draft this revises.")
    },
    async (args) => {
      const found = await target(args.exercise_id, args.new_exercise);
      if ("error" in found) return errorText(found.error);
      const shape = checkMeasure(found.fields.measure, { weightLb: args.weight_lb, reps: args.reps, seconds: args.seconds });
      if (shape) return errorText(shape);
      if (args.goal_id) {
        const goals = await listExerciseGoals(db, userName, true);
        if (!goals.some((goal) => goal.id === args.goal_id && goal.exerciseId === found.exercise?.id)) return errorText("No goal with that id on this exercise.");
      }
      const slot = resolveDraftId(args.replaces);
      if ("error" in slot) return errorText(slot.error);
      const goal = { weightLb: args.weight_lb, reps: args.reps, sets: args.sets, seconds: args.seconds };
      const history = found.exercise ? await listTopSets(db, userName, found.exercise.id) : [];
      const progress = found.exercise && args.status === "active" ? goalProgress({ ...goal, exerciseId: found.exercise.id }, history).line : null;
      putDraft({
        type: "exercise_goal",
        id: slot.id,
        exercise_id: found.exercise?.id ?? null,
        new_exercise: found.isNew ? found.fields : null,
        exercise_name: found.fields.name,
        goal_id: args.goal_id,
        goal,
        status: args.status,
        progress,
        saved_id: null
      });
      return text({ draft_id: slot.id, goal: setLine(goal), progress });
    }
  );

  return [listExercisesTool, draftExercise, draftTopSet, draftGoal];
}
