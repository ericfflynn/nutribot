import { MemoriesView } from "../memory-ui";
import { AppShell, Login } from "../shared-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { isLive, listMemories } from "@/lib/memories";
import { getPool } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Everything the app remembers about the owner (docs/dreaming.md#the-memory-page):
// one row per kind, ordered by how long it lasts, and what's over or deleted
// (forgotten) last. Opened from the chat's header.
export default async function MemoriesPage() {
  const user = await getSessionUser();
  if (!user) return <Login />;
  const today = todayLocalDate();
  const db = getPool();
  const memories = db ? await listMemories(db, user.name, ["active", "resolved", "forgotten"]) : [];
  const newestFirst = [...memories].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <AppShell user={user} date={today} active={null} title="Memories">
      <MemoriesView live={newestFirst.filter((memory) => isLive(memory, today))} past={newestFirst.filter((memory) => !isLive(memory, today))} />
    </AppShell>
  );
}
