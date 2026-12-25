import { randomUUID } from "node:crypto";

import * as fc from "fast-check";
import { expect, it } from "vitest";

import type { ChallengeRecord, ChallengeStore } from "../../packages/core/src/index.js";

// Every UTF-16 string, including the broken surrogate pairs that a JSON request body can contain.
const anyString = fc
  .array(fc.oneof(fc.integer({ max: 0xffff, min: 0 }), fc.constantFrom(0xd800, 0xdfff, 0x22, 0x5c, 0)), {
    maxLength: 20,
    minLength: 1
  })
  .map((units) => String.fromCharCode(...units))
  .filter((value) => value.trim().length > 0);

const anyRecord: fc.Arbitrary<ChallengeRecord> = fc.record({
  attemptsRemaining: fc.integer({ max: 10, min: 1 }),
  challengeId: fc.uuid(),
  channel: fc.constantFrom("sms" as const, "email" as const),
  createdAt: fc.date({ max: new Date("2100-01-01"), min: new Date("2000-01-01"), noInvalidDate: true }),
  expiresAt: fc.integer({ max: 600, min: 60 }).map((seconds) => new Date(Date.now() + seconds * 1000)),
  otpHash: fc.stringMatching(/^[0-9a-f]{64}$/),
  purpose: anyString,
  recipient: anyString
});

/**
 * The properties that core needs from every ChallengeStore.
 * `nextStore` can return a different connection to the same data on each call.
 */
export function testChallengeStoreContract(nextStore: () => ChallengeStore): void {
  it("gives each attempt to exactly one of the parallel callers", async () => {
    await fc.assert(
      fc.asyncProperty(anyRecord, fc.integer({ max: 30, min: 1 }), async (record, callers) => {
        await nextStore().create(record);

        const results = await Promise.all(
          Array.from({ length: callers }, () => nextStore().takeAttempt(record.challengeId))
        );

        const counts = results.map((result) => result?.attemptsRemaining).sort((a, b) => Number(b) - Number(a));
        const expected = Array.from({ length: callers }, (_, index) => Math.max(0, record.attemptsRemaining - index));
        expect(counts).toEqual(expected);
        for (const result of results) {
          expect({ ...result, attemptsRemaining: record.attemptsRemaining }).toEqual(record);
        }
      })
    );
  });

  it("lets exactly one parallel caller delete a record, and never brings it back", async () => {
    await fc.assert(
      fc.asyncProperty(
        anyRecord,
        fc.array(fc.constantFrom("delete" as const, "takeAttempt" as const), { maxLength: 20, minLength: 1 }),
        async (record, calls) => {
          await nextStore().create(record);

          const deletes = await Promise.all([
            nextStore().delete(record.challengeId),
            ...calls.map(async (call) => {
              const result = await nextStore()[call](record.challengeId);
              return call === "delete" && result === true;
            })
          ]);

          expect(deletes.filter(Boolean)).toHaveLength(1);
          await expect(nextStore().takeAttempt(record.challengeId)).resolves.toBeNull();
          await expect(nextStore().delete(record.challengeId)).resolves.toBe(false);
        }
      )
    );
  });

  it("gives the sends of one key to exactly maxSends parallel callers", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ max: 5, min: 1 }), fc.integer({ max: 30, min: 1 }), async (key, maxSends, callers) => {
        await nextStore().takeSend(`other-${key}`, 1, 60_000);

        const waits = await Promise.all(
          Array.from({ length: callers }, () => nextStore().takeSend(key, maxSends, 60_000))
        );

        expect(waits.filter((wait) => wait === 0)).toHaveLength(Math.min(maxSends, callers));
        for (const wait of waits) {
          expect(wait).toBeGreaterThanOrEqual(0);
          expect(wait).toBeLessThanOrEqual(60_000);
        }
      })
    );
  });

  it("allows at most maxSends in any window of real time, and returns the exact wait", async () => {
    const windowMilliseconds = 60;
    const anyCase = fc.record({
      delays: fc.array(fc.integer({ max: 50, min: 0 }), { maxLength: 12, minLength: 4 }),
      maxSends: fc.integer({ max: 3, min: 1 })
    });
    const checkCase = async ({ delays, maxSends }: { delays: number[]; maxSends: number }) => {
      const key = randomUUID();
      const sends: Array<{ after: number; before: number }> = [];
      let wait = 0;
      for (const delay of delays) {
        await sleep(delay);
        const before = Date.now();
        wait = await nextStore().takeSend(key, maxSends, windowMilliseconds);
        const after = Date.now();

        // The store reads its clock between `before` and `after`, so the end of the window has bounds.
        const first = sends.at(-maxSends);
        if (wait === 0) {
          if (sends.length >= maxSends && first) {
            expect(after - first.before).toBeGreaterThanOrEqual(windowMilliseconds);
          }
          sends.push({ after, before });
        } else {
          expect(sends.length).toBeGreaterThanOrEqual(maxSends);
          expect(wait).toBeGreaterThanOrEqual(Number(first?.before) + windowMilliseconds - after);
          expect(wait).toBeLessThanOrEqual(Number(first?.after) + windowMilliseconds - before);
        }
      }

      if (wait > 0) {
        // One extra millisecond, because a timer can fire early by a part of a millisecond.
        await sleep(wait + 1);
        await expect(nextStore().takeSend(key, maxSends, windowMilliseconds)).resolves.toBe(0);
      }
    };

    // The cases only wait, so they run at the same time.
    await fc.assert(
      fc.asyncProperty(fc.array(anyCase, { maxLength: 25, minLength: 25 }), async (cases) => {
        await Promise.all(cases.map(checkCase));
      }),
      { numRuns: 2 }
    );
  });
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
