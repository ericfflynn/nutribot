import type { ProfilePoint } from "@/lib/profile-core";

// A profile section's points, each under its label, details tucked beneath
// (option B of the reading mockup, Dec 13, 2026). Used on the Profile page,
// its history, and the chat's proposal card.
export function ProfilePoints({ points, mark }: { points: ProfilePoint[]; mark?: "in" | "out" }) {
  return (
    <ul className={`profile-points${mark ? ` profile-points-${mark}` : ""}`}>
      {points.map((point, index) => (
        <li key={`${point.label ?? ""}:${point.text}:${index}`}>
          {point.label ? <strong>{point.label}</strong> : null}
          <p>{mark === "out" ? <s>{point.text}</s> : point.text}</p>
          {point.subs.length ? (
            <ul>
              {point.subs.map((sub, subIndex) => (
                <li key={`${sub}:${subIndex}`}>{mark === "out" ? <s>{sub}</s> : sub}</li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// The row preview: the labels, or the first point when there are none.
export function pointsPreview(points: ProfilePoint[]) {
  const labels = points.map((point) => point.label).filter(Boolean);
  return labels.length ? labels.join(" · ") : (points[0]?.text ?? "");
}
