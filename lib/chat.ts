// The chat (chat_conversations, chat_messages). The current conversation is
// the user's latest; "New chat" starts another. Assistant rows carry the
// drafts shown with that reply; saving a draft records the new row's id on
// the draft so it can't be saved twice.
import type { Pool } from "pg";
import type { BrainReply, Draft, Turn } from "./brain";
import type { CheckinKind } from "./checkin";
import { todayLocalDate } from "./dates";
import { FULL_LOOKUP_REPLIES, type Lookup } from "./lookups";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  drafts: Draft[];
  createdAt: string;
  // What the reply looked up; read only for Claude (withLookups), never sent to the page.
  lookups?: Lookup[];
};

// How much of the thread Claude sees, and how far back drafts stay editable.
export const HISTORY_TURNS = 10;
const OPEN_DRAFT_MESSAGES = 3;

export async function newConversation(db: Pool, userName: string) {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.chat_conversations (user_name) values ($1) returning id::text`,
    [userName]
  );
  return rows[0].id;
}

// The latest conversation, started on first use. Each day starts fresh: a
// conversation whose last message was before today (local) is left behind.
export async function currentConversation(db: Pool, userName: string) {
  const { rows } = await db.query<{ id: string; stale: boolean }>(
    `
    select
      c.id::text as "id",
      coalesce(
        (select max(m.created_at) from public.chat_messages m where m.conversation_id = c.id)
          at time zone $2 < $3::date,
        false
      ) as "stale"
    from public.chat_conversations c
    where c.user_name = $1
    order by c.created_at desc
    limit 1
    `,
    [userName, process.env.APP_TIME_ZONE || "America/New_York", todayLocalDate()]
  );
  const latest = rows[0];
  return latest && !latest.stale ? latest.id : newConversation(db, userName);
}

export async function listMessages(
  db: Pool,
  userName: string,
  conversationId: string,
  limit: number,
  options: { withLookups?: boolean } = {}
): Promise<ChatMessage[]> {
  const { rows } = await db.query<ChatMessage>(
    `
    select id::text as "id", role, content, drafts, created_at::text as "createdAt"${options.withLookups ? `, lookups` : ""}
    from (
      select * from public.chat_messages
      where user_name = $1 and conversation_id = $2
      order by id desc
      limit $3
    ) recent
    order by id
    `,
    [userName, conversationId, limit]
  );
  return rows;
}

// The last HISTORY_TURNS messages; the last FULL_LOOKUP_REPLIES replies carry
// their lookups in full, earlier ones as a line (lib/lookups.ts).
export function historyFrom(messages: ChatMessage[]): Turn[] {
  const recent = messages.slice(-HISTORY_TURNS);
  const replies = recent.filter((message) => message.role === "assistant");
  const full = new Set(replies.slice(-FULL_LOOKUP_REPLIES));
  return recent.map((message) =>
    message.role === "assistant" && message.lookups?.length
      ? { role: message.role, text: message.content, lookups: message.lookups, fullLookups: full.has(message) }
      : { role: message.role, text: message.content }
  );
}

// The newest version of each draft from the last few replies.
function recentDraftsFrom(messages: ChatMessage[]): Draft[] {
  const recent = messages.filter((message) => message.role === "assistant").slice(-OPEN_DRAFT_MESSAGES);
  const byId = new Map<string, Draft>();
  for (const message of recent) {
    // Memory notes are already saved and Claude sees memories on their own.
    for (const draft of message.drafts) if (draft.type !== "memory") byId.set(draft.id, draft);
  }
  return [...byId.values()];
}

// Unsaved, undiscarded drafts from the last few replies.
export function openDraftsFrom(messages: ChatMessage[]): Draft[] {
  return recentDraftsFrom(messages).filter((draft) => !draft.saved_id && !draft.discarded);
}

// Drafts from the last few replies that were saved, so a follow-up ("add
// that I was stressed") edits what was saved instead of adding a duplicate.
export function savedDraftsFrom(messages: ChatMessage[]): Draft[] {
  return recentDraftsFrom(messages).filter((draft) => draft.saved_id);
}

// Meals and workouts saved from this conversation and deleted since (on
// Training or Today). The messages still say they were saved, so Claude has
// to be told, or it refuses to log them again.
export async function deletedDraftsFrom(db: Pick<Pool, "query">, userName: string, messages: ChatMessage[]): Promise<Draft[]> {
  const bySavedId = new Map<string, Draft>();
  for (const message of messages) {
    for (const draft of message.drafts) {
      if ((draft.type === "meal" || draft.type === "workout") && draft.saved_id) bySavedId.set(draft.saved_id, draft);
    }
  }
  if (!bySavedId.size) return [];
  const { rows } = await db.query<{ id: string }>(
    `
    select id::text as "id" from public.workout_sessions where user_name = $1 and id::text = any($2::text[])
    union all
    select id::text from public.macro_entries where user_name = $1 and id::text = any($2::text[])
    `,
    [userName, [...bySavedId.keys()]]
  );
  for (const row of rows) bySavedId.delete(row.id);
  return [...bySavedId.values()];
}

export async function appendExchange(
  db: Pool,
  userName: string,
  conversationId: string,
  userText: string,
  reply: BrainReply
) {
  const client = await db.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into public.chat_messages (user_name, conversation_id, role, content) values ($1, $2, 'user', $3)`,
      [userName, conversationId, userText]
    );
    const { rows } = await client.query<{ id: string }>(
      `
      insert into public.chat_messages (user_name, conversation_id, role, content, drafts, lookups)
      values ($1, $2, 'assistant', $3, $4::jsonb, $5::jsonb)
      returning id::text
      `,
      [userName, conversationId, reply.reply, JSON.stringify(reply.drafts), JSON.stringify(reply.lookups)]
    );
    await client.query("commit");
    return rows[0].id;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// A message from the assistant with nothing before it: the morning brief,
// posted as the first message of the day's chat.
// A message Claude starts. kind says which (checkin, winddown, brief), so
// check-ins can look back at their own and the answers they got.
export async function appendAssistantMessage(db: Pool, userName: string, conversationId: string, text: string, kind: "checkin" | "winddown" | "brief" | null = null) {
  await db.query(
    `insert into public.chat_messages (user_name, conversation_id, role, content, kind) values ($1, $2, 'assistant', $3, $4)`,
    [userName, conversationId, text, kind]
  );
}

// Loads one draft for saving, locked so two taps can't save it twice. The
// callback runs inside the transaction and returns the updated draft.
export async function withDraft<T>(
  db: Pool,
  userName: string,
  messageId: string,
  draftId: string,
  update: (draft: Draft, client: import("pg").PoolClient) => Promise<{ draft: Draft; result: T }>
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const { rows } = await client.query<{ drafts: Draft[] }>(
      `
      select drafts from public.chat_messages
      where id = $1 and user_name = $2 and role = 'assistant'
      for update
      `,
      [messageId, userName]
    );
    const drafts = rows[0]?.drafts;
    const draft = drafts?.find((item) => item.id === draftId);
    if (!drafts || !draft) {
      throw new Error("Draft not found.");
    }
    if (draft.saved_id || draft.discarded) {
      throw new Error("This draft was already saved or discarded.");
    }
    // A revision keeps the draft's id in a later reply. A view that missed it
    // (an app left open) would otherwise save or discard the old version.
    const { rowCount } = await client.query(
      `
      select 1 from public.chat_messages
      where user_name = $1 and role = 'assistant' and id > $2
        and conversation_id = (select conversation_id from public.chat_messages where id = $2)
        and drafts @> jsonb_build_array(jsonb_build_object('id', $3::text))
      limit 1
      `,
      [userName, messageId, draftId]
    );
    if (rowCount) throw new Error("This draft was revised since. Close and reopen the chat to see the latest.");
    const { draft: updated, result } = await update(draft, client);
    await client.query(`update public.chat_messages set drafts = $3::jsonb where id = $1 and user_name = $2`, [
      messageId,
      userName,
      JSON.stringify(drafts.map((item) => (item.id === draftId ? updated : item)))
    ]);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// The check-ins the owner has answered in chat on a date: Today's card sends
// its answers as "Morning check-in: …" or "Evening check-in: …".
export async function answeredCheckins(db: Pool, userName: string, date: string): Promise<Set<CheckinKind>> {
  const { rows } = await db.query<{ kind: CheckinKind }>(
    `
    select distinct case when content ilike 'morning check-in%' then 'morning' else 'evening' end as "kind"
    from public.chat_messages
    where user_name = $1
      and role = 'user'
      and (content ilike 'morning check-in%' or content ilike 'evening check-in%')
      and (created_at at time zone $2)::date = $3::date
    `,
    [userName, process.env.APP_TIME_ZONE || "America/New_York", date]
  );
  return new Set(rows.map((row) => row.kind));
}
