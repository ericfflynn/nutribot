import { redirect } from "next/navigation";

// The Memories page was replaced by the profile (December 4, 2026).
export default function MemoriesPage() {
  redirect("/profile");
}
