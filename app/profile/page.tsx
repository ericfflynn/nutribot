import { ProfileView } from "../profile-ui";
import { AppShell, Login } from "../shared-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { isLive, listMemories } from "@/lib/memories";
import { getProfile, listProfileVersions } from "@/lib/profile";
import { dueSections } from "@/lib/profile-core";
import { getPool } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// What the app knows about the owner (docs/chat-redesign-plan.md, Phase 1):
// the profile's sections, their check-ins and history. Opened from the
// chat's header. The older memories are linked at the bottom until they're
// folded in.
export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) return <Login />;
  const today = todayLocalDate();
  const db = getPool();
  const [entries, versions, memories] = db
    ? await Promise.all([getProfile(db, user.name), listProfileVersions(db, user.name), listMemories(db, user.name, ["active"])])
    : [[], [], []];

  return (
    <AppShell user={user} date={today} active={null} title="Profile">
      <ProfileView
        entries={entries}
        due={dueSections(entries, today)}
        versions={versions}
        memoryCount={memories.filter((memory) => isLive(memory, today)).length}
      />
    </AppShell>
  );
}
