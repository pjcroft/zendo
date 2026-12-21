// Sessions the removed App feature started, and nothing more (build 76).
//
// App is gone: no sidecar, no routes, no card, no descriptor in the
// sidebar. What it left behind is real threads, though. Its Builder,
// Checker and Tester sessions were plain top-level starts marked
// `origin: "app-thread"`, with the Lead named only in thread metadata,
// and Paul's sidebar has shown the placed ones as ordinary children
// since build 66. Deleting this file along with the feature would do
// two things nobody asked for: the unplaced sessions from before build
// 66 would arrive as anonymous top-level threads, and the placed ones
// would take the sidecar's cleanup archive at face value and vanish
// from under their Lead. So the origin test stays, as data
// compatibility only. It starts nothing, offers nothing, and it can go
// the day those sessions do.

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Whether the Core lists this session as one the removed App feature started. */
export function isLegacyAppGate(session: { origin?: unknown }): boolean {
  return session.origin === "app-thread";
}

/**
 * A gate that was placed under its Lead. An unplaced one has no title
 * or parent a Mac can use, so adopting it could only ever produce the
 * anonymous row the filter was written to prevent.
 */
export function isPlacedLegacyAppGate(session: {
  origin?: unknown;
  meta?: unknown;
}): boolean {
  if (!isLegacyAppGate(session)) return false;
  const parent = record(record(record(session.meta)?.parent)?.value);
  return (
    typeof parent?.parent_session_id === "string" &&
    parent.parent_session_id !== ""
  );
}
