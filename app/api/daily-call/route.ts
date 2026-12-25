import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import { ensureDailyCall, getDailyCall } from "@/lib/body-state/call";
import { localDateTime } from "@/lib/dates";
import { getPool } from "@/lib/supabase";

export const dynamic = "force-dynamic";
// Making the call takes up to a minute or two.
export const maxDuration = 300;

const WAIT_MS = 150_000;
const POLL_MS = 4_000;

// Asked after each sync from the app (HealthSync in app/health-sync.tsx):
// makes today's call if it's due and missing, or waits for the one in
// progress. { withoutSleep: true } (pull to refresh) makes it with no sleep.
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ready: false }, { status: 401 });
  const db = getPool();
  if (!db || user.name !== process.env.GOOGLE_HEALTH_USER) return Response.json({ ready: false });
  const body = (await request.json().catch(() => ({}))) as { withoutSleep?: boolean };
  const date = localDateTime().slice(0, 10);
  let result: { status: string };
  try {
    result = await ensureDailyCall(db, user.name, { withoutSleep: body.withoutSleep === true });
  } catch {
    console.error("daily call failed");
    return Response.json({ ready: false });
  }
  if (result.status === "in progress") {
    const until = Date.now() + WAIT_MS;
    while (Date.now() < until && !(await getDailyCall(db, user.name, date))) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  const ready = (await getDailyCall(db, user.name, date)) != null;
  const made = result.status === "made" || (result.status === "in progress" && ready);
  if (made) revalidatePath("/");
  return Response.json({ ready, made });
}
