import { writeNudge, type NudgeKind } from "../lib/nudges";
import { todayLocalDate } from "../lib/dates";
import { getPool } from "../lib/supabase";

// Prints the wind-down or a check-in Claude would send now, without posting
// or pushing anything. For tuning lib/nudges.ts.
// Usage: npm run nudge -- [winddown|nudge] ["a note for Claude"] [--force]
// (--force writes a check-in even when they chatted in the last 2 hours)
const args = process.argv.slice(2).filter((arg) => arg !== "--force");
const [kindArg = "winddown", note = null] = args;
const kind: NudgeKind = kindArg === "nudge" ? "nudge" : "winddown";
const db = getPool();
const userName = process.env.GOOGLE_HEALTH_USER;
if (!db || !userName) {
  console.error("Needs DATABASE_URL and GOOGLE_HEALTH_USER.");
  process.exit(1);
}

(async () => {
  const { text, skipped } = await writeNudge(db, userName, todayLocalDate(), kind, note, { ignoreRecentChat: process.argv.includes("--force") });
  console.log(skipped ? `(skipped: ${skipped})${text ? `\n${text}` : ""}` : text);
  await db.end();
})().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await db.end();
  process.exit(1);
});
