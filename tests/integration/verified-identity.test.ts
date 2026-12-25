import { randomUUID } from "node:crypto";

import * as fc from "fast-check";
import { createClient } from "redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner, type VerifiedChallenge } from "@otp-service/core";
import { createVerifyChallengeHandler as createExpressVerifyHandler } from "@otp-service/express";
import { createVerifyChallengeHandler as createFastifyVerifyHandler } from "@otp-service/fastify";
import { createNestOtpModule } from "@otp-service/nest";
import { createRedisChallengeStore } from "@otp-service/redis-store";
import { InMemoryChallengeStore, RecordingDelivery } from "@otp-service/testkit";

import { frameworks, type OnVerified, type RunningApp } from "../support/http-frameworks.js";

const signer = hmacOtpSigner({ secret: "identity-secret" });
const policy = { maxVerifyAttempts: 3, otpLength: 6, sendLimit: false, ttlSeconds: 600 } as const;
const url = process.env.REDIS_URL;

/** Rule 14 in docs/invariants.md: the server learns who was verified from the library, not from the client. */
describe.skipIf(url === undefined && process.env.CI === undefined)("verified identity over HTTP with a real Redis", () => {
  const keyPrefix = `otp-test:${randomUUID()}`;
  const redis = createClient({ url: url ?? "redis://localhost:6379" });
  const delivery = new RecordingDelivery();
  const otpService = createOtpService({
    delivery,
    policy,
    signer,
    store: createRedisChallengeStore({ client: redis, keyPrefix })
  });
  const apps = new Map<string, RunningApp>();
  const verified = new Map<string, VerifiedChallenge>();
  const recordVerified: OnVerified = (challenge) => {
    expect(verified.has(challenge.challengeId)).toBe(false);
    verified.set(challenge.challengeId, challenge);
  };
  let onVerified = recordVerified;

  beforeAll(async () => {
    await redis.connect();
    for (const [name, start] of Object.entries(frameworks)) {
      apps.set(name, await start(otpService, (challenge, response) => onVerified(challenge, response)));
    }
  });

  afterAll(async () => {
    await Promise.all([...apps.values()].map((app) => app.close()));
    for await (const keys of redis.scanIterator({ MATCH: `${keyPrefix}*` })) {
      if (keys.length > 0) {
        await redis.del(keys);
      }
    }
    await redis.close();
  });

  const text = fc
    .oneof(fc.string({ unit: "binary" }), fc.constantFrom("LOGIN", "+15551234567", "\ud800", '","recipient":"x'))
    .filter((value) => value.trim().length > 0);
  const input = fc.record({ channel: fc.constantFrom("sms", "email"), purpose: text, recipient: text });

  it.each(Object.keys(frameworks))("%s gives the server the values from generate, for any verify body", async (name) => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(input, input), { maxLength: 5, minLength: 1 }), async (cases) => {
        const challenges = [];
        for (const [generated, claimed] of cases) {
          const { body, status } = await post(name, "generate", generated);
          expect(status).toBe(201);
          const { challengeId } = body as { challengeId: string };
          challenges.push({ challengeId, claimed, generated, otp: otpFor(challengeId) });
        }

        const answers = await Promise.all(
          // The verify request names another channel, purpose and recipient. They must have no effect.
          challenges.map(({ challengeId, claimed, otp }) => post(name, "verify", { ...claimed, challengeId, otp }))
        );

        challenges.forEach(({ challengeId, generated }, index) => {
          expect(verified.get(challengeId)).toEqual({
            challengeId,
            channel: generated.channel,
            purpose: generated.purpose.trim(),
            recipient: generated.recipient.trim(),
            status: "VERIFIED"
          });
          // The client gets no recipient or purpose back.
          expect(answers[index]).toMatchObject({ status: 200 });
          expect(answers[index]?.body).toEqual({ challengeId, status: "VERIFIED" });
        });
      }),
      { numRuns: 50 }
    );
  });

  it.each(Object.keys(frameworks))("%s runs onVerified only for the one correct code, before the response", async (name) => {
    let calls = 0;
    onVerified = async (_challenge, response) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      calls += 1;
      response.header("set-cookie", "session=1");
    };
    try {
      const { challengeId, otp } = await generate(name);
      expect(await post(name, "verify", { challengeId, otp: "wrong" })).toMatchObject({ cookie: null, status: 400 });
      expect(calls).toBe(0);

      const answers = await Promise.all([1, 2].map(() => post(name, "verify", { challengeId, otp })));
      expect(answers.map(({ cookie, status }) => ({ cookie, status })).sort((a, b) => a.status - b.status)).toEqual([
        { cookie: "session=1", status: 200 },
        { cookie: null, status: 410 }
      ]);
      expect(calls).toBe(1);
    } finally {
      onVerified = recordVerified;
    }
  });

  it.each(Object.keys(frameworks))("%s does not answer VERIFIED when onVerified fails, and the code stays used", async (name) => {
    onVerified = () => Promise.reject(new Error("session store is down"));
    try {
      const { challengeId, otp } = await generate(name);
      expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ status: 500 });
      expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ status: 410 });
    } finally {
      onVerified = recordVerified;
    }
  });

  async function generate(name: string): Promise<{ challengeId: string; otp: string }> {
    const { body } = await post(name, "generate", { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });
    const { challengeId } = body as { challengeId: string };
    return { challengeId, otp: otpFor(challengeId) };
  }

  function otpFor(challengeId: string): string {
    return delivery.requests.find((request) => request.challengeId === challengeId)?.otp ?? "";
  }

  async function post(name: string, route: string, body: unknown): Promise<{ body: unknown; cookie: string | null; status: number }> {
    const response = await fetch(`${apps.get(name)?.url}/otp/${route}`, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    // Express answers an unexpected error with HTML.
    const answer = await response.text();
    return {
      body: response.status === 500 ? answer : JSON.parse(answer),
      cookie: response.headers.get("set-cookie"),
      status: response.status
    };
  }
});

describe("verified identity without a safe setup", () => {
  it.each(["channel", "purpose", "recipient"])("stops when a custom store loses the %s", async (field) => {
    const store = new InMemoryChallengeStore();
    const delivery = new RecordingDelivery();
    const otpService = createOtpService({
      delivery,
      policy,
      signer,
      store: {
        create: (record) => store.create(record),
        delete: (id) => store.delete(id),
        takeAttempt: async (id) => ({ ...(await store.takeAttempt(id)), [field]: undefined }) as never,
        takeSend: (...input) => store.takeSend(...input)
      }
    });
    await otpService.generateChallenge({ channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });

    const { challengeId, otp } = delivery.lastRequest();
    await expect(otpService.verifyChallenge({ challengeId, otp })).rejects.toThrow(field);
  });

  it("does not compile or start without onVerified", () => {
    const otpService = createOtpService({ delivery: new RecordingDelivery(), policy, signer, store: new InMemoryChallengeStore() });

    // @ts-expect-error onVerified is required
    expect(() => createExpressVerifyHandler({ otpService })).toThrow("onVerified");
    // @ts-expect-error onVerified is required
    expect(() => createFastifyVerifyHandler({ otpService })).toThrow("onVerified");
    // @ts-expect-error onVerified is required
    expect(() => createNestOtpModule({ otpService })).toThrow("onVerified");
  });
});
