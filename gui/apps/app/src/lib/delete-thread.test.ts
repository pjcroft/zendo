import { describe, expect, it, vi } from "vitest";
import { deleteThreadWithVerification } from "./delete-thread";

const http = (status: number) => Object.assign(new Error(`http ${status}`), { status });

describe("delete verification (build 56)", () => {
  it("treats a lost response as success when the thread is gone", async () => {
    vi.useFakeTimers();
    try {
      const remove = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
      const read = vi.fn(async () => { throw http(404); });
      const pending = deleteThreadWithVerification({ remove, read });
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toBeUndefined();
      expect(remove.mock.calls.length).toBe(6);
      expect(read).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it("still reports a genuine failure when the thread is there", async () => {
    vi.useFakeTimers();
    try {
      const pending = deleteThreadWithVerification({
        remove: async () => { throw new TypeError("Failed to fetch"); },
        read: async () => ({ id: "t1" }),
      });
      const assertion = expect(pending).rejects.toThrow("Failed to fetch");
      await vi.runAllTimersAsync();
      await assertion;
    } finally { vi.useRealTimers(); }
  });
  it("doesn't verify or retry a refusal the server meant", async () => {
    const remove = vi.fn(async () => { throw http(409); });
    const read = vi.fn();
    await expect(deleteThreadWithVerification({ remove, read })).rejects.toMatchObject({ status: 409 });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  });
  it("accepts an already-deleted answer", async () => {
    await expect(deleteThreadWithVerification({
      remove: async () => ({ ok: true, alreadyDeleted: true }), read: vi.fn(),
    })).resolves.toBeUndefined();
  });
});
