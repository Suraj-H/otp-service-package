import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  createOtpService,
  hmacOtpSigner,
  type ChallengeStore,
  type VerifyChallengeResult
} from "../../packages/core/src/index.js";
import { InMemoryChallengeStore } from "../../packages/testkit/src/index.js";
import { testChallengeStoreContract } from "../support/challenge-store-contract.js";
import { forEachInterleaving } from "../support/interleavings.js";

const OTP = { right: "123456", wrong: "000000" } as const;
type Guess = keyof typeof OTP;

const INPUT = { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" } as const;

const START = Date.parse("2026-04-04T10:00:00.000Z");
const TTL_SECONDS = 600;

describe("InMemoryChallengeStore contract", () => {
  const store = new InMemoryChallengeStore();
  testChallengeStoreContract(() => store);
});

describe("verifyChallenge invariants (docs/invariants.md)", () => {
  it("hold in every order of up to 4 parallel guesses, with and without expiry", async () => {
    let orders = 0;

    for (const maxVerifyAttempts of [1, 2, 3]) {
      for (const guesses of guessMixes(4)) {
        for (const expires of [false, true]) {
          orders += await forEachInterleaving((step) =>
            checkParallelGuesses({ expires, guesses, maxVerifyAttempts, step })
          );
        }
      }
    }

    // Guards against a harness that explores nothing.
    expect(orders).toBeGreaterThan(10_000);
  }, 60_000);

  it("match a simple reference model for every sequence of guesses and delays", async () => {
    const action = fc.oneof(
      fc.constantFrom<Guess>("right", "wrong", "wrong", "wrong"),
      fc.integer({ max: TTL_SECONDS * 1000, min: 0 })
    );

    await fc.assert(
      fc.asyncProperty(fc.integer({ max: 5, min: 1 }), fc.array(action, { maxLength: 12 }), async (limit, actions) => {
        let now = START;
        const { challengeId, service } = await startChallenge(new InMemoryChallengeStore(), limit, () => new Date(now));
        const model = { attempts: limit, exists: true };

        for (const next of actions) {
          if (typeof next === "number") {
            now += next;
            continue;
          }

          const result = await service.verifyChallenge({ challengeId, otp: OTP[next] });
          expect(result).toEqual({ challengeId, ...expectedResult(model, next, now) });
        }
      }),
      { numRuns: 500 }
    );
  });
});

async function checkParallelGuesses(input: {
  expires: boolean;
  guesses: readonly Guess[];
  maxVerifyAttempts: number;
  step: () => Promise<void>;
}): Promise<void> {
  const store = new InMemoryChallengeStore();
  const { challengeId, compared, service } = await startChallenge(
    {
      create: (record) => store.create(record),
      delete: async (id) => {
        await input.step();
        return store.delete(id);
      },
      takeAttempt: async (id) => {
        await input.step();
        return store.takeAttempt(id);
      },
      takeSend: (...input) => store.takeSend(...input)
    },
    input.maxVerifyAttempts,
    () => new Date(START)
  );

  // The database can expire the record between any two steps.
  const expiry = input.expires ? input.step().then(() => store.delete(challengeId)) : undefined;
  const results = await Promise.all(
    input.guesses.map((guess) => service.verifyChallenge({ challengeId, otp: OTP[guess] }))
  );
  await expiry;

  const verified = results.filter((result) => result.status === "VERIFIED");
  const context = JSON.stringify({ ...input, results });

  expect(compared.total, `attempt limit: ${context}`).toBeLessThanOrEqual(input.maxVerifyAttempts);
  expect(verified.length, `single use: ${context}`).toBeLessThanOrEqual(1);
  input.guesses.forEach((guess, index) => {
    if (guess === "wrong") {
      expect(results[index]?.status, `wrong OTP: ${context}`).not.toBe("VERIFIED");
    }
  });
  if (verified.length === 1 || input.expires) {
    expect(store.list(), `no return of a removed challenge: ${context}`).toEqual([]);
  }
  if (compared.right > 0 && !input.expires) {
    expect(verified.length, `a right OTP that got an attempt succeeds: ${context}`).toBe(1);
  }
}

async function startChallenge(store: ChallengeStore, maxVerifyAttempts: number, clock: () => Date) {
  const signer = hmacOtpSigner({ secret: "invariant-secret" });
  const compared = { right: 0, total: 0 };
  const challengeId = "challenge";
  const service = createOtpService({
    challengeIdGenerator: () => challengeId,
    clock,
    delivery: { sendChallenge: () => Promise.resolve() },
    otpGenerator: () => OTP.right,
    policy: { maxVerifyAttempts, otpLength: 6, ttlSeconds: TTL_SECONDS },
    signer: {
      hash: (otp) => signer.hash(otp),
      verify: (otp, otpHash) => {
        const isRight = signer.verify(otp, otpHash);
        compared.total += 1;
        compared.right += isRight ? 1 : 0;
        return isRight;
      }
    },
    store
  });
  await service.generateChallenge(INPUT);

  return { challengeId, compared, service };
}

type WithoutId<T> = T extends unknown ? Omit<T, "challengeId"> : never;

function expectedResult(
  model: { attempts: number; exists: boolean },
  guess: Guess,
  now: number
): WithoutId<VerifyChallengeResult> {
  if (!model.exists || now >= START + TTL_SECONDS * 1000) {
    return { status: "EXPIRED" };
  }

  if (model.attempts === 0) {
    return { status: "ATTEMPTS_EXCEEDED" };
  }

  model.attempts -= 1;
  if (guess === "right") {
    model.exists = false;
    return { ...INPUT, status: "VERIFIED" };
  }

  return model.attempts === 0
    ? { status: "ATTEMPTS_EXCEEDED" }
    : { attemptsRemaining: model.attempts, status: "INVALID" };
}

/** All mixes of 1 to `max` guesses. Order inside a mix does not matter: every order is explored. */
function guessMixes(max: number): Guess[][] {
  const mixes: Guess[][] = [];
  for (let total = 1; total <= max; total += 1) {
    for (let right = 0; right <= total; right += 1) {
      mixes.push(Array.from({ length: total }, (_, index) => (index < right ? "right" : "wrong")));
    }
  }

  return mixes;
}
