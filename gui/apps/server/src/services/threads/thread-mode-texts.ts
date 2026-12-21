// Short and Lean's words, on their own so anything can carry them
// without dragging the database work in thread-modes.ts along. That
// file decides when a thread needs them again and re-exports these,
// so every harness hears one set of sentences.

// The concise lines used to sit unconditionally in the shared system prompt template. They live here now,
// because a Short toggle that leaves "Be very concise" in the base prompt isn't a toggle at all.
export const SHORT_MODE_TEXT =
  "Short mode is on. Lead with the answer or result, then only what Paul needs to act on. " +
  "Use normal sentences in plain English, never fragments. Skip greetings, filler, recaps, and closing offers. " +
  "Keep code, paths, numbers, and errors exact. " +
  "These rules govern what you say to Paul, not the work you produce — book prose, customer documents, emails, and files get the length they need. " +
  "Security warnings and irreversible actions always get a full explanation.";

// The never-cut list comes first and verbatim, ahead of the ladder, so an agent skimming for permission to
// do less meets the limits before it meets the licence.
export const LEAN_MODE_TEXT =
  "Lean mode is on. Never cut: tests around deletion, recovery paths, verification, security, accessibility, " +
  "validation at trust boundaries, or customer-complete work. " +
  "For everything else, run the ladder before building: does this need to exist at all, is it already in the repo, " +
  "does the platform or standard library do it, does an installed dependency cover it, and only then write the minimum that fully works. " +
  "Prefer fewer files, lines, dependencies, and abstractions, and reuse existing patterns. " +
  "Add a small test for logic that's risky or easy to get wrong, not for everything. " +
  "When you take a shortcut, mark it with a comment that starts with shortcut: and says what would make you revisit it. " +
  "Your reply names what you didn't check. " +
  "Don't relitigate scope Paul already settled — lean means a smaller build of the agreed thing, not a smaller agreement.";
