import { describe, expect, it } from "vitest";

import type { ChallengeRecord } from "@otp-service/core";

import { createRedisChallengeStore, type RedisStoreClient } from "../src/index.js";

describe("@otp-service/redis-store", () => {
  it("stores a serialized challenge with the time until expiresAt", async () => {
    const client = new FakeRedisClient();
    const store = createRedisChallengeStore({
      client,
      clock: () => new Date("2026-04-04T10:00:00.000Z")
    });

    await store.create(exampleRecord());

    expect(client.lastCall).toEqual({
      keys: ["otp:challenge:challenge-123"],
      arguments: [JSON.stringify({
        attemptsRemaining: 3,
        channel: "sms",
        challengeId: "challenge-123",
        createdAt: "2026-04-04T10:00:00.000Z",
        expiresAt: "2026-04-04T10:10:00.000Z",
        otpHash: "hashed-otp",
        purpose: "LOGIN",
        recipient: "+15551234567"
      }), "600000"]
    });
  });

  it("deserializes a stored challenge record back into domain types", async () => {
    const client = new FakeRedisClient();
    client.data.set(
      "otp:challenge:challenge-123",
      JSON.stringify({
        attemptsRemaining: 2,
        channel: "email",
        challengeId: "challenge-123",
        createdAt: "2026-04-04T10:00:00.000Z",
        expiresAt: "2026-04-04T10:10:00.000Z",
        otpHash: "hashed-otp",
        purpose: "VERIFY_EMAIL",
        recipient: "alice@example.com"
      })
    );

    const store = createRedisChallengeStore({ client });

    await expect(store.takeAttempt("challenge-123")).resolves.toEqual({
      attemptsRemaining: 2,
      channel: "email",
      challengeId: "challenge-123",
      createdAt: new Date("2026-04-04T10:00:00.000Z"),
      expiresAt: new Date("2026-04-04T10:10:00.000Z"),
      otpHash: "hashed-otp",
      purpose: "VERIFY_EMAIL",
      recipient: "alice@example.com"
    });
  });

  it("rejects malformed Redis payloads instead of trusting them", async () => {
    const client = new FakeRedisClient();
    client.data.set("otp:challenge:challenge-123", "{\"challengeId\":123}");

    const store = createRedisChallengeStore({ client });

    await expect(store.takeAttempt("challenge-123")).rejects.toThrow(
      "Redis challenge record attemptsRemaining must be an integer."
    );
  });

  it("rejects a send limit result that is not a number, instead of allowing the send", async () => {
    const store = createRedisChallengeStore({ client: new FakeRedisClient() });

    await expect(store.takeSend("key", 3, 600_000)).rejects.toThrow("must return the send limit result as a number");
  });
});

/** Covers only serialization. tests/integration/core-redis.test.ts runs the scripts on a real Redis. */
class FakeRedisClient implements RedisStoreClient {
  readonly data = new Map<string, string>();
  lastCall: { arguments: string[]; keys: string[] } | null = null;

  del(key: string): Promise<number> {
    return Promise.resolve(this.data.delete(key) ? 1 : 0);
  }

  eval(_script: string, options: { arguments: string[]; keys: string[] }): Promise<unknown> {
    this.lastCall = options;
    return Promise.resolve(this.data.get(options.keys[0] ?? "") ?? null);
  }
}

function exampleRecord(overrides: Partial<ChallengeRecord> = {}): ChallengeRecord {
  return {
    attemptsRemaining: 3,
    channel: "sms",
    challengeId: "challenge-123",
    createdAt: new Date("2026-04-04T10:00:00.000Z"),
    expiresAt: new Date("2026-04-04T10:10:00.000Z"),
    otpHash: "hashed-otp",
    purpose: "LOGIN",
    recipient: "+15551234567",
    ...overrides
  };
}
