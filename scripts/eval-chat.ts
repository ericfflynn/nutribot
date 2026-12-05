// Replays a set of chat messages through the chat brain without saving
// anything, and records what it did: the reply, the drafts (in short), what it
// looked up and how long it took. Used to compare prompts
// (docs/chat-redesign-plan.md, Phase 2).
//
// The messages are real, so they live in evals/private/ (gitignored):
// messages.json is [{ label, message, now, view_date, history: [{ role, text }], open_drafts? }].
// Usage: npm run eval:chat -- --label before [--only "meal"] [--concurrency 3]
// Writes evals/private/results-<label>.json.
import { readFileSync, writeFileSync } from "fs";
import { runBrain, type Draft, type Turn } from "../lib/brain";
import { getPool } from "../lib/supabase";

type Case = { label: string; message: string; now: string; view_date: string; history: Turn[]; open_drafts?: Draft[] };

const args = process.argv.slice(2);
const flag = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : undefined;
};
const label = flag("label");
const only = flag("only");
const concurrency = Number(flag("concurrency") ?? 3);
const db = getPool();
if (!label || !db) {
  console.error('Usage: npm run eval:chat -- --label <name> [--only <text>] [--concurrency 3] (needs DATABASE_URL)');
  process.exit(1);
}

// The parts of a draft worth comparing between prompts.
function brief(draft: Draft): Record<string, unknown> {
  switch (draft.type) {
    case "meal":
      return {
        type: "meal",
        meal_type: draft.meal_type,
        edits: draft.edits?.id ?? null,
        items: draft.estimate.items.map((item) => `${item.name}: ${Math.round(item.calories)} cal, ${Math.round(item.protein_g)}g P`),
        calories: Math.round(draft.estimate.items.reduce((sum, item) => sum + item.calories, 0))
      };
    case "workout":
      return { type: "workout", name: draft.name, workout_type: draft.workout_type, muscles: draft.muscle_groups, rpe: draft.rpe };
    case "journal":
      return { type: "journal", kind: draft.kind, ratings: draft.ratings, tags: draft.tags, offer: draft.offer ?? false };
    case "profile":
      return { type: "profile", section: draft.section, after: draft.after };
    case "feedback":
      return { type: "feedback", kind: draft.kind, title: draft.title };
    default:
      return { type: draft.type };
  }
}

async function runCase(item: Case) {
  const started = Date.now();
  try {
    const reply = await runBrain(item.message, {
      db: db!,
      userName: process.env.GOOGLE_HEALTH_USER || "owner",
      viewDate: item.view_date,
      history: item.history,
      openDrafts: item.open_drafts ?? [],
      syncIfMissing: false,
      dryRun: true,
      now: new Date(item.now)
    });
    return { label: item.label, message: item.message, reply: reply.reply, drafts: reply.drafts.map(brief), lookups: reply.lookups.map((lookup) => lookup.tool), ms: Date.now() - started };
  } catch (error) {
    return { label: item.label, message: item.message, error: error instanceof Error ? error.message : String(error), ms: Date.now() - started };
  }
}

async function main() {
  const cases = (JSON.parse(readFileSync("evals/private/messages.json", "utf8")) as Case[]).filter((item) => !only || item.label.includes(only));
  const results: Awaited<ReturnType<typeof runCase>>[] = new Array(cases.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, cases.length) }, async () => {
      while (next < cases.length) {
        const index = next++;
        results[index] = await runCase(cases[index]);
        console.log(`${index + 1}/${cases.length} ${cases[index].label} (${Math.round(results[index].ms / 1000)}s)`);
      }
    })
  );
  writeFileSync(`evals/private/results-${label}.json`, JSON.stringify(results, null, 2));
  const times = results.map((result) => result.ms).sort((a, b) => a - b);
  console.log(`Wrote evals/private/results-${label}.json. Median ${Math.round(times[Math.floor(times.length / 2)] / 1000)}s, errors ${results.filter((result) => "error" in result).length}.`);
  await db!.end();
}

main();
