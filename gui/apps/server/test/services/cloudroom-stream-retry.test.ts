import { describe, expect, it } from "vitest";
import {
  noteStreamFailure,
  QuietReplay,
  streamBackoffMs,
  streamRetryDue,
  type ReplayNotification,
  type StreamRetryState,
} from "../../src/services/cloudroom/stream-retry.js";

// Build 56 simulations: these prove the ceilings the code enforces, not
// timings from Paul's Mac.
describe("quiet replay (build 56)", () => {
  it("turns a 5,000-record catch-up into one notification at the head", () => {
    const sent: ReplayNotification[] = [];
    let caughtUp = 0;
    const gate = new QuietReplay(
      (notification) => sent.push(notification),
      () => {
        caughtUp += 1;
      },
    );
    gate.setHead(5_000, 0);
    for (let sequence = 1; sequence <= 5_000; sequence += 1) {
      gate.note(
        sequence,
        sequence % 2 ? ["item/completed" as never] : ["item/started" as never],
        sequence % 100 === 0,
        sequence === 2_500,
      );
      if (sequence < 5_000) expect(sent).toHaveLength(0);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]?.historyRewritten).toBe(true);
    expect(sent[0]?.stateChanged).toBe(true);
    expect(sent[0]?.eventTypes).toHaveLength(2);
    expect(caughtUp).toBe(1);

    // Live again afterwards: each new record goes straight out.
    gate.note(5_001, [], true);
    gate.note(5_002, [], true);
    expect(sent).toHaveLength(3);
  });

  it("stays live when the head is unknown or already handled", () => {
    const sent: ReplayNotification[] = [];
    const unknown = new QuietReplay((n) => sent.push(n));
    unknown.setHead(null, 10);
    unknown.note(11, [], true);
    const done = new QuietReplay((n) => sent.push(n));
    done.setHead(10, 10);
    done.note(11, [], true);
    expect(sent).toHaveLength(2);
  });

  it("flushes saved records when a replay breaks before the head", () => {
    const sent: ReplayNotification[] = [];
    const gate = new QuietReplay((n) => sent.push(n));
    gate.setHead(1_000, 0);
    gate.note(10, [], true);
    gate.flush();
    gate.flush();
    expect(sent).toHaveLength(1);
  });
});

describe("stream reconnect backoff (build 56)", () => {
  it("doubles to a one-minute ceiling, with jitter, and resets after a healthy stream", () => {
    const middle = () => 0.5;
    expect(streamBackoffMs(1, middle)).toBe(2_000);
    expect(streamBackoffMs(2, middle)).toBe(4_000);
    expect(streamBackoffMs(5, middle)).toBe(32_000);
    expect(streamBackoffMs(20, middle)).toBe(60_000);
    expect(streamBackoffMs(3, () => 0)).toBeLessThan(streamBackoffMs(3, () => 1));
    const stuck = noteStreamFailure({ attempts: 9, nextAt: 0 }, 1_000, 100, middle);
    expect(stuck.attempts).toBe(10);
    const healthy = noteStreamFailure(stuck, 2_000, 120_000, middle);
    expect(healthy).toEqual({ attempts: 1, nextAt: 4_000 });
  });

  it("keeps 100 stuck threads under 600 reconnects in the minute after the first", () => {
    // Every thread fails the instant it connects; the delivery tick runs
    // every 1.5 s, exactly as it does live. Deterministic jitter spread.
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const states = new Map<string, StreamRetryState | undefined>(
      Array.from({ length: 100 }, (_, i) => [`t${i}`, undefined]),
    );
    let firstMinute = 0;
    let secondMinute = 0;
    for (let now = 0; now < 120_000; now += 1_500) {
      for (const [id, state] of states) {
        if (!streamRetryDue(state, now)) continue;
        if (now < 60_000) firstMinute += 1;
        else secondMinute += 1;
        states.set(id, noteStreamFailure(state, now, 200, random));
      }
    }
    // Without backoff this is 100 threads × 40 ticks = 4,000 a minute.
    expect(secondMinute).toBeLessThan(600);
    expect(secondMinute).toBeLessThan(firstMinute);
    // The exact simulated numbers, so a regression has to move them:
    // 4,000 a minute becomes 505, then 106 once the backoff settles.
    expect({ firstMinute, secondMinute }).toEqual({
      firstMinute: 505,
      secondMinute: 106,
    });
  });
});
