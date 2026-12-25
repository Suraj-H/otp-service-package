import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { OtpDelivery } from "@otp-service/core";
import { createResendEmailProvider } from "@otp-service/provider-email-resend";
import { createTwilioSmsProvider } from "@otp-service/provider-sms-twilio";

type Post = (url: string, input: { body: string | URLSearchParams }) => Promise<{ json(): Promise<unknown>; status: number }>;

const localPart = fc.stringMatching(/^[a-z0-9.+_-]{1,20}$/);

const providers = {
  email: {
    create: (post: Post): OtpDelivery =>
      createResendEmailProvider({ apiKey: "key", from: "otp@example.com", httpClient: { post } }),
    recipient: localPart.map((name) => `${name}@example.com`)
  },
  sms: {
    create: (post: Post): OtpDelivery =>
      createTwilioSmsProvider({ accountSid: "AC1", authToken: "token", from: "+15550000000", httpClient: { post } }),
    recipient: fc.stringMatching(/^\+[1-9][0-9]{6,13}$/)
  }
};

/** The parts of the provider request that the recipient can read. */
function readableText(body: string | URLSearchParams | undefined): unknown {
  if (body instanceof URLSearchParams) {
    return { from: body.get("From"), text: body.get("Body") };
  }

  const { from, subject, text } = JSON.parse(body ?? "{}") as Record<string, unknown>;
  return { from, subject, text };
}

describe.each(["sms", "email"] as const)("default %s message", (channel) => {
  it("is the same for every purpose and recipient", async () => {
    const bodies: Array<string | URLSearchParams> = [];
    const delivery = providers[channel].create((_url, { body }) => {
      bodies.push(body);
      return Promise.resolve({ json: () => Promise.resolve({ id: "email_1", sid: "SM1" }), status: 200 });
    });

    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, unit: "grapheme" }), providers[channel].recipient, async (purpose, recipient) => {
        await delivery.sendChallenge({
          challengeId: "challenge-1",
          channel,
          expiresAt: new Date("2026-01-01T00:10:00.000Z"),
          otp: "123456",
          purpose,
          recipient
        });

        const text = "Your OTP is 123456. It expires at 2026-01-01T00:10:00.000Z.";
        expect(readableText(bodies.at(-1))).toEqual(
          channel === "sms" ? { from: "+15550000000", text } : { from: "otp@example.com", subject: "Your OTP", text }
        );
      }),
      { numRuns: 300 }
    );
  });
});
