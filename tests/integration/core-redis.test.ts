import { randomUUID } from "node:crypto";

import * as fc from "fast-check";
import { createClient } from "redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner } from "../../packages/core/src/index.js";
import { createRedisChallengeStore } from "../../packages/redis-store/src/index.js";
import { testChallengeStoreContract } from "../support/challenge-store-contract.js";

// Atomicity is a property of the Redis server, so a fake client cannot test it.
// For a local run: REDIS_URL=redis://localhost:6379 pnpm test. CI never skips these tests.
const url = process.env.REDIS_URL;

describe.skipIf(url === undefined && process.env.CI === undefined)("core + redis-store with a real Redis", () => {
  const keyPrefix = `otp-test:${randomUUID()}`;
  const clients = Array.from({ length: 4 }, () => createClient(url === undefined ? {} : { url }));
  const stores = clients.map((client) => createRedisChallengeStore({ client, keyPrefix }));
  const [redis] = clients as [(typeof clients)[number]];
  let turn = 0;

  // Uses the connections in turn, so parallel calls reach Redis on different connections.
  const nextStore = () => {
    turn += 1;
    return stores[turn % stores.length] as (typeof stores)[number];
  };

  beforeAll(async () => {
    await Promise.all(clients.map((client) => client.connect()));
  });

  afterAll(async () => {
    for await (const keys of redis.scanIterator({ MATCH: `${keyPrefix}:*` })) {
      if (keys.length > 0) {
        await redis.del(keys);
      }
    }
    await Promise.all(clients.map((client) => client.close()));
  });

  testChallengeStoreContract(nextStore);

  it("keeps the attempt limit and single use for parallel guesses", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ max: 5, min: 1 }),
        fc.array(fc.constantFrom("123456", "000000"), { maxLength: 50, minLength: 1 }),
        async (maxVerifyAttempts, guesses) => {
          const signer = hmacOtpSigner({ secret: "redis-secret" });
          let comparisons = 0;
          const service = createOtpService({
            delivery: { sendChallenge: () => Promise.resolve() },
            otpGenerator: () => "123456",
            policy: { maxVerifyAttempts, otpLength: 6, ttlSeconds: 600 },
            signer: {
              hash: (otp) => signer.hash(otp),
              verify: (otp, otpHash) => {
                comparisons += 1;
                return signer.verify(otp, otpHash);
              }
            },
            store: {
              create: (record) => nextStore().create(record),
              delete: (id) => nextStore().delete(id),
              takeAttempt: (id) => nextStore().takeAttempt(id)
            }
          });
          const { challengeId } = await service.generateChallenge({
            channel: "sms",
            purpose: "LOGIN",
            recipient: "+15551234567"
          });

          const results = await Promise.all(guesses.map((otp) => service.verifyChallenge({ challengeId, otp })));

          const verified = results.filter((result) => result.status === "VERIFIED").length;
          expect(comparisons).toBeLessThanOrEqual(maxVerifyAttempts);
          expect(verified).toBeLessThanOrEqual(1);
          expect(await redis.exists(`${keyPrefix}:${challengeId}`)).toBe(verified === 1 ? 0 : 1);
        }
      )
    );
  });

  it("does not extend the expiry when an attempt is used", async () => {
    const challengeId = randomUUID();
    await nextStore().create({
      attemptsRemaining: 3,
      challengeId,
      channel: "sms",
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
      otpHash: "hash",
      purpose: "LOGIN",
      recipient: "+15551234567"
    });
    const key = `${keyPrefix}:${challengeId}`;
    expect(await redis.ttl(key)).toBeGreaterThan(590);
    await redis.expire(key, 60);

    await nextStore().takeAttempt(challengeId);

    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it("rejects a record that it cannot count, instead of giving a free attempt", async () => {
    const challengeId = randomUUID();
    await redis.set(`${keyPrefix}:${challengeId}`, '{"recipient":"x","attemptsRemaining":3}');

    await expect(nextStore().takeAttempt(challengeId)).rejects.toThrow("unexpected format");
  });
});
