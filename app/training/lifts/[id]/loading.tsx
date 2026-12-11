import Link from "next/link";

// Shown at once when a lift is tapped, while its page loads.
export default function LiftLoading() {
  return (
    <div className="app">
      <main className="app-content lift-loading" aria-busy="true" aria-label="Loading the lift">
        <Link href="/training" className="lift-back">
          ‹ Training
        </Link>
        <div style={{ height: 120 }} />
        <div style={{ height: 260 }} />
        <div style={{ height: 180 }} />
      </main>
    </div>
  );
}
