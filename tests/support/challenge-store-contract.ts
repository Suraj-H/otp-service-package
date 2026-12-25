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
}
