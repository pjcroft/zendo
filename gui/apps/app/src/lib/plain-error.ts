// Plain words for errors Paul actually reads.
//
// The ordinary local picker used to probe this Mac for CLIs that live on
// the server, and what reached Paul was the raw spawn failure —
// "spawn agy ENOENT" — in a tooltip or a toast. That text names an errno,
// not a problem he can act on, and it isn't even true about the server.
// The probes are the real bug and they're fixed where they happen; this
// is the backstop, so a raw failure from anywhere (a harness, a sidecar,
// a proxy) still arrives as a sentence.

const RAW_PATTERNS: ReadonlyArray<{ pattern: RegExp; plain: string }> = [
  {
    // spawn agy ENOENT, spawn /path/to/codex ENOENT, ENOENT: no such file…
    pattern: /\bspawn\b[^\n]*\bENOENT\b|\bENOENT\b[^\n]*\bspawn\b/i,
    plain:
      "That tool isn't installed on the machine that was asked to run it, so nothing started.",
  },
  {
    pattern: /\bENOENT\b|no such file or directory/i,
    plain: "Something it needed isn't where it expected, so nothing started.",
  },
  {
    pattern: /\bEACCES\b|\bEPERM\b|permission denied/i,
    plain: "It wasn't allowed to run that, so nothing started.",
  },
  {
    pattern:
      /\bECONNREFUSED\b|\bECONNRESET\b|\bETIMEDOUT\b|\bENOTFOUND\b|\bEAI_AGAIN\b|fetch failed|network error|socket hang up/i,
    plain: "Zendo couldn't reach the server just now. Nothing was started.",
  },
  {
    pattern: /^\s*(TypeError|ReferenceError|RangeError|Error):/i,
    plain: "",
  },
];

/**
 * A server or harness message, made readable. A message that's already a
 * plain sentence passes through untouched — the server writes good ones,
 * and rewriting them here would lose the detail that matters. Only raw
 * machine text (an errno, a spawn failure, a stack-ish first line) gets
 * replaced, by `fallback` when there's nothing better to say.
 */
export function plainErrorMessage(
  message: string | null | undefined,
  fallback: string,
): string {
  const text = message?.trim();
  if (!text) return fallback;
  for (const { pattern, plain } of RAW_PATTERNS) {
    if (pattern.test(text)) return plain || fallback;
  }
  // A stack trace or a JSON blob isn't a sentence either.
  if (text.includes("\n    at ") || text.startsWith("{") || text.startsWith("[")) {
    return fallback;
  }
  return text;
}

/** The same, for a detail string that would otherwise be quoted inline. */
export function plainErrorDetail(
  detail: string | null | undefined,
): string | undefined {
  const text = detail?.trim();
  if (!text) return undefined;
  const plain = plainErrorMessage(text, "");
  return plain || undefined;
}
