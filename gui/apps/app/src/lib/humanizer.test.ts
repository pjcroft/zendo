import { describe, expect, it } from "vitest";
import { promptInputSchema } from "@cloudroom/domain";
import { humanizeRequest, HUMANIZE_VISIBLE_TEXT } from "./humanizer";

// Deliberately awkward: leading and trailing blank lines, a code fence,
// backticks, an em dash, curly quotes, and a trailing space. Paul asked for
// that version humanized, so the agent has to receive it character for
// character rather than a tidied copy.
const TAPPED =
  "\n\nHere's a draft you can send:\n\nHi — I hope this email finds you well. " +
  "Learn AI isn't just a course, it's a “comprehensive” program.\n\n" +
  "```sh\n  curl -s https://example.com  \n```\n\nThanks,\nPaul \n";

describe("humanizeRequest", () => {
  it("queues one short visible line and one agent-only block", () => {
    const input = humanizeRequest(TAPPED);

    expect(input).toHaveLength(2);
    expect(input[0]).toEqual({
      type: "text",
      text: "Humanize that draft — revision only, please.",
      mentions: [],
    });
    expect(HUMANIZE_VISIBLE_TEXT.length).toBeLessThan(80);
    expect(input[0]).not.toHaveProperty("visibility");
    expect(input[1]).toMatchObject({ type: "text", visibility: "agent-only" });
    // The queued-message route parses this shape, so pin it here rather
    // than finding out from a refused tap.
    for (const part of input) {
      expect(promptInputSchema.parse(part)).toEqual(part);
    }
  });

  it("carries the tapped message exactly, and only in the hidden block", () => {
    const [visible, hidden] = humanizeRequest(TAPPED);

    expect(hidden?.type === "text" && hidden.text).toContain(TAPPED);
    expect(visible?.type === "text" && visible.text).not.toContain("Learn AI");
  });

  it("bundles the whole skill without its frontmatter or the add-a-fact permission", () => {
    const hidden = humanizeRequest("A draft.")[1];
    const text = hidden?.type === "text" ? hidden.text : "";

    // First, middle, and last of the skill, so a truncated bundle fails.
    expect(text).toContain("# Humanizer");
    expect(text).toContain("### 12. Overused AI words");
    expect(text).toContain("### 26. Re-explaining what the reader knows");
    expect(text).toContain("## Sources");
    expect(text).toContain("`</skill>`");
    expect(text).not.toContain("name: humanizer");
    expect(text).not.toContain('version: "5.0.0"');
    // The one behavioural edit: an invented detail in an outreach email is
    // worse than a dash too many.
    expect(text).not.toContain("a fact you know to be true");
    expect(text).toContain("If you lack a useful detail, simplify or ask.");
  });

  it("wraps the skill in a revision-only instruction", () => {
    const hidden = humanizeRequest("A draft.")[1];
    const text = hidden?.type === "text" ? hidden.text : "";

    expect(text).toContain("Return only the revised text.");
    expect(text).toContain("no notes about what you changed");
    expect(text).toContain(
      "revise the draft itself and leave the explanation out",
    );
    expect(text).toContain(
      "Leave code, commands, file paths, and quoted output exactly as they are",
    );
    expect(text).toContain("Don't add facts");
    // The skill also describes editing files on disk; the button never does.
    expect(text).toContain("Don't touch any file");
    // Wrapper first, then the skill, then the message, so the agent reads
    // what it's being asked for before it reads 5,000 tokens of patterns.
    expect(text.indexOf("Return only the revised text.")).toBeLessThan(
      text.indexOf("# Humanizer"),
    );
    expect(text.indexOf("## Sources")).toBeLessThan(text.indexOf("A draft."));
  });

  it("stays well inside the prompt limit even for a long reply", () => {
    const long = "A paragraph of the report. ".repeat(400);
    const hidden = humanizeRequest(long)[1];
    const text = hidden?.type === "text" ? hidden.text : "";

    expect(text).toContain(long);
    expect(new TextEncoder().encode(text).length).toBeLessThan(256 * 1024);
  });
});
