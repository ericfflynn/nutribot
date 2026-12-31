import { AppShell, Login } from "../shared-ui";
import { DayTrendsSwitch, TrendsView } from "../trends-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { getPool } from "@/lib/supabase";
import { loadTrends } from "@/lib/trends-load";

export default async function TrendsPage() {
  const user = await getSessionUser();
  if (!user) {
    return <Login />;
  }
  const today = todayLocalDate();
  const db = getPool();
  if (!db) {
    return (
      <AppShell user={user} date={today} active="home" title="Trends">
        <p className="footnote">Add DATABASE_URL to see your data.</p>
      </AppShell>
    );
  }

  return (
    <AppShell user={user} date={today} active="home" title="Trends" headerAction={<DayTrendsSwitch active="trends" />}>
      <TrendsView {...(await loadTrends(db, user.name, today))} />
    </AppShell>
  );
}
