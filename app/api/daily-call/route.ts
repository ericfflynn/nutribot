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

// Today's morning card waits on this: it makes the day's call if it's due
// and missing, or waits for one another request (or the cron) is making, and
// answers once there is one, so the page can refresh and show it.
export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ready: false }, { status: 401 });
  const db = getPool();
  if (!db || user.name !== process.env.GOOGLE_HEALTH_USER) return Response.json({ ready: false });
  const date = localDateTime().slice(0, 10);
  let result: { status: string };
  try {
    result = await ensureDailyCall(db, user.name);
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
  if (ready) revalidatePath("/");
  // making: another request is still making it, so the page asks again.
  return Response.json({ ready, making: !ready && result.status === "in progress" });
}
