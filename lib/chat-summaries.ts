// Continuity across days (docs/chat-redesign-plan.md, Phase 3). Each day's
// chat starts fresh; once a conversation is left behind (the day moved on, or
// "New chat"), Claude writes a few sentences about it. The chat and the
// morning call read the last week's summaries as <recent_conversations>.
import type { Pool } from "pg";
import { runClaude } from "./claude-brain";
import { addDays } from "./dates";

const SUMMARY_DAYS = 7;
const TRANSCRIPT_MAX_CHARS = 40_000;
const timeZone = () => process.env.APP_TIME_ZONE || "America/New_York";

const SUMMARY_PROMPT = `You are NutriBot, the owner's coach and companion. Below is one day's chat between you and them. Write a note to yourself about it, to read in later conversations: what they talked about, how they seemed, what they decided or planned, and anything left open or worth following up. Write about them ("They…"), in 2 to 4 plain sentences, at most 90 words, no lists. Keep what would change how you talk with them or what you suggest; drop the rest. Leave out routine logging (a meal, a workout) unless something about it matters. Write only the note.`;

// Conversations left behind in the last week that have no summary yet and in
// which the owner said something.
async function unsummarized(db: Pool, userName: string, today: string) {
  const { rows } = await db.query<{ id: string }>(
    `
    select c.id::text as "id"
    from public.chat_conversations c
    join public.chat_messages m on m.conversation_id = c.id
    where c.user_name = $1 and c.summary is null and c.created_at >= ($3::date - $4::int)
    group by c.id
    having bool_or(m.role = 'user')
      and (
        (max(m.created_at) at time zone $2)::date < $3::date
        or c.id <> (select id from public.chat_conversations where user_name = $1 order by created_at desc limit 1)
      )
    order by min(m.created_at)
    `,
    [userName, timeZone(), today, SUMMARY_DAYS + 1]
  );
  return rows.map((row) => row.id);
}

async function transcript(db: Pool, conversationId: string) {
  const { rows } = await db.query<{ role: string; content: string }>(
    `select role, content from public.chat_messages where conversation_id = $1 order by id`,
    [conversationId]
  );
  const text = rows.map((row) => `${row.role === "user" ? "Them" : "You"}: ${row.content}`).join("\n\n");
  // Keep the end when it's long: where the day landed matters most.
  return text.length > TRANSCRIPT_MAX_CHARS ? `…\n${text.slice(-TRANSCRIPT_MAX_CHARS)}` : text;
}

// Writes the missing summaries. Safe to run often and side by side: a
// conversation is summarized once, the first writer wins.
// dryRun returns them without saving.
export async function summarizeConversations(db: Pool, userName: string, today: string, options: { dryRun?: boolean } = {}) {
  const ids = await unsummarized(db, userName, today);
  const written = await Promise.all(
    ids.map(async (id) => {
      const run = await runClaude({ system: SUMMARY_PROMPT, prompt: `<chat>\n${await transcript(db, id)}\n</chat>`, maxTurns: 1 });
      const summary = run.text.trim();
      if (summary && !options.dryRun) {
        await db.query(`update public.chat_conversations set summary = $2 where id = $1 and summary is null`, [id, summary]);
      }
      return { id, summary };
    })
  );
  return written.filter((item) => item.summary);
}

// The <recent_conversations> block: the last week's summaries, newest first,
// leaving out the conversation in progress (its history is already there).
export async function describeRecentConversations(db: Pool, userName: string, today: string, currentId?: string) {
  const { rows } = await db.query<{ date: string; summary: string }>(
    `
    select to_char((min(m.created_at) at time zone $2)::date, 'YYYY-MM-DD') as "date", c.summary
    from public.chat_conversations c
    join public.chat_messages m on m.conversation_id = c.id
    where c.user_name = $1 and c.summary is not null and c.summary <> ''
      and c.created_at >= $3::date and ($4::uuid is null or c.id <> $4::uuid)
    group by c.id, c.summary
    order by min(m.created_at) desc
    `,
    [userName, timeZone(), addDays(today, -SUMMARY_DAYS), currentId ?? null]
  );
  if (!rows.length) return "";
  return `<recent_conversations>\n${rows.map((row) => `${row.date}: ${row.summary}`).join("\n\n")}\n</recent_conversations>`;
}
