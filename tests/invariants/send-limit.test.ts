import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner, type OtpPolicy } from "@otp-service/core";
import { InMemoryChallengeStore, RecordingDelivery } from "@otp-service/testkit";

const START = Date.parse("2026-04-04T10:00:00.000Z");

describe("send limit (docs/invariants.md)", () => {
  it("matches a model that remembers every send, for any requests and delays", async () => {
    const request = fc.record({
      channel: fc.constantFrom("sms" as const, "email" as const),
      // Full seconds reach the exact end of a window.
      delay: fc.oneof(fc.integer({ max: 5, min: 0 }).map((seconds) => seconds * 1000), fc.integer({ max: 12_000, min: 0 })),
      person: fc.constantFrom("a@example.com", "b@example.com"),
      purpose: fc.string({ minLength: 1 }).filter((value) => value.trim().length > 0),
      spelling: fc.constantFrom(
        (value: string) => value,
        (value: string) => value.toUpperCase(),
        (value: string) => ` ${value} `
      )
    });

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ max: 4, min: 1 }),
        fc.integer({ max: 20, min: 1 }),
        fc.array(request, { maxLength: 25 }),
        async (maxSends, windowSeconds, requests) => {
          let now = START;
          const { delivery, service } = setup({ maxSends, windowSeconds }, () => new Date(now));
          const history: Array<{ person: string; time: number }> = [];

          for (const { channel, delay, person, purpose, spelling } of requests) {
            now += delay;
            const recent = history.filter(
              (send) => send.person === person && send.time > now - windowSeconds * 1000
            );
            const result = await service.generateChallenge({ channel, purpose, recipient: spelling(person) });

            if (recent.length < maxSends) {
              expect(result.status).toBe("CHALLENGE_CREATED");
              history.push({ person, time: now });
            } else {
              const wait = Number(recent.at(-maxSends)?.time) + windowSeconds * 1000 - now;
              expect(result).toEqual({ retryAfterSeconds: Math.ceil(wait / 1000), status: "SEND_LIMIT_EXCEEDED" });
            }
            expect(delivery.requests).toHaveLength(history.length);
          }
        }
      ),
      { numRuns: 500 }
    );
  });

  it("is on by default, and is off only with false", async () => {
    const countSends = async (sendLimit?: OtpPolicy["sendLimit"]) => {
      const { delivery, service } = setup(sendLimit, () => new Date(START));
      for (let index = 0; index < 10; index += 1) {
        await service.generateChallenge({ channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });
      }
      return delivery.requests.length;
    };

    await expect(countSends()).resolves.toBe(3);
    await expect(countSends(false)).resolves.toBe(10);
  });

  it.each([
    { maxSends: 0, windowSeconds: 600 },
    { maxSends: 3, windowSeconds: 0 },
    { maxSends: 1.5, windowSeconds: 600 },
    { maxSends: 3, windowSeconds: Number.NaN }
  ])("rejects the invalid limit %j", (sendLimit) => {
    expect(() => setup(sendLimit, () => new Date(START))).toThrow("must be positive integers");
  });
});

function setup(sendLimit: OtpPolicy["sendLimit"], clock: () => Date) {
  const delivery = new RecordingDelivery();
  const service = createOtpService({
    clock,
    delivery,
    policy: {
      maxVerifyAttempts: 3,
      otpLength: 6,
      ttlSeconds: 600,
      ...(sendLimit === undefined ? {} : { sendLimit })
    },
    signer: hmacOtpSigner({ secret: "send-limit-secret" }),
    store: new InMemoryChallengeStore(clock)
  });

  return { delivery, service };
}
