import { randomUUID } from "node:crypto";

import * as fc from "fast-check";
import { Redis as IoRedis } from "ioredis";
import { createClient } from "redis";
import { createClient as createClientV4 } from "redis-v4";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner } from "../../packages/core/src/index.js";
import { createRedisChallengeStore, type RedisStoreClient } from "../../packages/redis-store/src/index.js";
import { testChallengeStoreContract } from "../support/challenge-store-contract.js";

// Atomicity is a property of the Redis server, so a fake client cannot test it.
// For a local run: REDIS_URL=redis://localhost:6379 pnpm test. CI never skips these tests.
const url = process.env.REDIS_URL;
const serverUrl = url ?? "redis://localhost:6379";

describe.skipIf(url === undefined && process.env.CI === undefined)("core + redis-store with a real Redis", () => {
  const keyPrefix = `otp-test:${randomUUID()}`;
  const redis = createClient({ url: serverUrl });
  const redisV4 = createClientV4({ url: serverUrl });
  const ioredis = new IoRedis(serverUrl, { lazyConnect: true });
  // The same wrapper as in packages/redis-store/README.md.
  const ioredisClient: RedisStoreClient = {
    del: (key) => ioredis.del(key),
    eval: (script, { arguments: args, keys }) => ioredis.eval(script, keys.length, ...keys, ...args)
  };
  const drivers: Array<[string, RedisStoreClient]> = [
    ["redis", redis],
    ["redis v4", redisV4],
    ["ioredis", ioredisClient]
  ];
  const stores = drivers.map(([, client]) => createRedisChallengeStore({ client, keyPrefix }));
  let turn = 0;

  // Uses the drivers in turn, so parallel calls reach Redis on different connections.
  const nextStore = () => {
    turn += 1;
    return stores[turn % stores.length] as (typeof stores)[number];
  };

  beforeAll(async () => {
    await Promise.all([redis.connect(), redisV4.connect(), ioredis.connect()]);
  });

  afterAll(async () => {
    for await (const keys of redis.scanIterator({ MATCH: `${keyPrefix}*` })) {
      if (keys.length > 0) {
        await redis.del(keys);
      }
    }
    await Promise.all([redis.close(), redisV4.quit(), ioredis.quit()]);
  });

  testChallengeStoreContract(nextStore);

  it("keeps the attempt limit and single use for parallel guesses", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ max: 5, min: 1 }),
        fc.array(fc.constantFrom("123456", "000000"), { maxLength: 50, minLength: 1 }),
        async (maxVerifyAttempts, guesses) => {
          const signer = hmacOtpSigner({ secret: "redis-secret" });
          const challengeId = randomUUID();
          let comparisons = 0;
          const service = createOtpService({
            challengeIdGenerator: () => challengeId,
            delivery: { sendChallenge: () => Promise.resolve() },
            otpGenerator: () => "123456",
            policy: { maxVerifyAttempts, otpLength: 6, sendLimit: false, ttlSeconds: 600 },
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
              takeAttempt: (id) => nextStore().takeAttempt(id),
              takeSend: (...input) => nextStore().takeSend(...input)
            }
          });
          await service.generateChallenge({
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

  it.each(drivers)("sets an expiry with %s, and does not extend it when an attempt is used", async (_name, client) => {
    const store = createRedisChallengeStore({ client, keyPrefix });
    const challengeId = randomUUID();
    await store.create({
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
    const fullTtl = await redis.ttl(key);
    expect(fullTtl).toBeGreaterThan(590);
    expect(fullTtl).toBeLessThanOrEqual(600);
    await redis.expire(key, 60);

    await store.takeAttempt(challengeId);

    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it.each(drivers)("limits sends with %s, and lets the send times expire", async (_name, client) => {
    const store = createRedisChallengeStore({ client, keyPrefix });
    const key = randomUUID();

    await expect(store.takeSend(key, 2, 600_000)).resolves.toBe(0);
    await expect(store.takeSend(key, 2, 600_000)).resolves.toBe(0);
    await expect(store.takeSend(key, 2, 600_000)).resolves.toBeGreaterThan(590_000);

    const redisKey = `${keyPrefix}-sends:${key}`;
    expect(await redis.lLen(redisKey)).toBe(2);
    expect(await redis.pTTL(redisKey)).toBeGreaterThan(590_000);
  });

  it("rejects a record that it cannot count, instead of giving a free attempt", async () => {
    const challengeId = randomUUID();
    await redis.set(`${keyPrefix}:${challengeId}`, '{"recipient":"x","attemptsRemaining":3}');

    await expect(nextStore().takeAttempt(challengeId)).rejects.toThrow("unexpected format");
  });
});
