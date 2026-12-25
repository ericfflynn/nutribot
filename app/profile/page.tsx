import { ProfileView } from "../profile-ui";
import { AppShell, GoalsForm, Login } from "../shared-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { getProfile, listProfileVersions } from "@/lib/profile";
import { dueSections } from "@/lib/profile-core";
import { getPool, getUserGoals } from "@/lib/supabase";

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
  const [entries, versions] = db ? await Promise.all([getProfile(db, user.name), listProfileVersions(db, user.name)]) : [[], []];
  const goals = db ? await getUserGoals(user.name, db) : null;

  return (
    <AppShell user={user} date={today} active="profile" title="Profile">
      <ProfileView
        entries={entries}
        due={dueSections(entries, today)}
        versions={versions}
      />
      {/* Daily nutrition targets, moved here from Today (Dec 25, 2026). */}
      {goals ? <GoalsForm goals={goals} returnTo="/profile" /> : null}
    </AppShell>
  );
}
