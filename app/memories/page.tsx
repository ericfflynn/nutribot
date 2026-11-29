import { MemoriesView } from "../memory-ui";
import { AppShell, Login } from "../shared-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { goalProgress, listExerciseGoals, listExercises, listTopSets, setLine } from "@/lib/exercises";
import { isLive, listMemories } from "@/lib/memories";
import { getPool } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Everything the app remembers about the owner (docs/dreaming.md#the-memory-page):
// one row per kind, ordered by how long it lasts, then workout goals, and
// what's over or deleted (forgotten) last. Opened from the chat's header.
export default async function MemoriesPage() {
  const user = await getSessionUser();
  if (!user) return <Login />;
  const today = todayLocalDate();
  const db = getPool();
  const [memories, exercises, topSets, goals] = db
    ? await Promise.all([listMemories(db, user.name, ["active", "resolved", "forgotten"]), listExercises(db, user.name, true), listTopSets(db, user.name), listExerciseGoals(db, user.name)])
    : [[], [], [], []];
  // Workout goals (exercise goals) at the bottom: "Back Squat · 300 lb × 1" with its progress.
  const workoutGoals = goals.flatMap((goal) => {
    const exercise = exercises.find((item) => item.id === goal.exerciseId);
    if (!exercise) return [];
    const progress = goalProgress(goal, topSets.filter((set) => set.exerciseId === goal.exerciseId));
    return [{ id: goal.id, title: `${exercise.name} · ${setLine(goal)}`, progress: progress.line, reached: progress.reached }];
  });
  const newestFirst = [...memories].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <AppShell user={user} date={today} active={null} title="Memories">
      <MemoriesView live={newestFirst.filter((memory) => isLive(memory, today))} past={newestFirst.filter((memory) => !isLive(memory, today))} workoutGoals={workoutGoals} />
    </AppShell>
  );
}
