import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { withTestHarness } from "../helpers/test-app.js";

// Build 65: feedback appends to a local log. It must not fetch anything,
// and the 4,000-character limit from #2669 still applies.
it("saves feedback locally, sends nothing, and still names the 4,000 limit", async () => {
  await withTestHarness(async (harness) => {
    const delivered = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    try {
      const send = (message: string) => harness.app.request("/api/v1/cloudroom/bug-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
      const ok = await send("x".repeat(4000));
      expect([ok.status, await ok.json()]).toEqual([200, { sent: false }]);
      const tooLong = await send("x".repeat(4001));
      expect(tooLong.status).toBe(400);
      expect((await tooLong.json()).message).toContain("4,000 characters");
      expect(delivered).not.toHaveBeenCalled();
      const log = await readFile(join(harness.config.dataDir, "zendo-bug-reports.jsonl"), "utf8");
      const entries = log.trim().split("\n").map((line) => JSON.parse(line));
      expect(entries).toHaveLength(1);
      expect(entries[0].message).toBe("x".repeat(4000));
    } finally {
      delivered.mockRestore();
    }
  });
});
