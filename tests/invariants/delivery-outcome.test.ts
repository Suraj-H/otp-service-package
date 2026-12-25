import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner, OtpDeliveryError, type OtpDelivery } from "@otp-service/core";
import { createResendEmailProvider } from "@otp-service/provider-email-resend";
import { createTwilioSmsProvider } from "@otp-service/provider-sms-twilio";
import { InMemoryChallengeStore } from "@otp-service/testkit";

interface FakeHttpClient {
  post(): Promise<{ json(): Promise<unknown>; status: number }>;
}

const providers = {
  email: (httpClient: FakeHttpClient, formatter?: () => string): OtpDelivery =>
    createResendEmailProvider({
      apiKey: "key",
      from: "otp@example.com",
      httpClient,
      ...(formatter ? { textFormatter: formatter } : {})
    }),
  sms: (httpClient: FakeHttpClient, formatter?: () => string): OtpDelivery =>
    createTwilioSmsProvider({
      accountSid: "AC123",
      authToken: "token",
      from: "+15550000000",
      httpClient,
      ...(formatter ? { messageFormatter: formatter } : {})
    })
};

const recipients = { email: "user@example.com", sms: "+15551234567" };

const anyJson = fc.oneof(
  fc.jsonValue(),
  fc.record({ id: fc.string(), sid: fc.string() }),
  fc.constant({ id: "email_1", sid: "SM1" })
);

const anyHttpResult = fc.oneof(
  fc.constant({ kind: "network error" as const }),
  fc.record({ kind: fc.constant("unreadable body" as const), status: fc.integer({ max: 599, min: 200 }) }),
  fc.record({ body: anyJson, kind: fc.constant("response" as const), status: fc.integer({ max: 599, min: 200 }) })
);

describe.each(["sms", "email"] as const)("generateChallenge with the %s provider", (channel) => {
  it("keeps the challenge exactly when the message could have been delivered", async () => {
    await fc.assert(
      fc.asyncProperty(anyHttpResult, fc.boolean(), async (result, formatterFails) => {
        let requests = 0;
        const delivery = providers[channel](
          {
            post: () => {
              requests += 1;
              return result.kind === "network error"
                ? Promise.reject(new Error("socket hang up"))
                : Promise.resolve({
                    json: () =>
                      result.kind === "response" ? Promise.resolve(result.body) : Promise.reject(new Error("bad JSON")),
                    status: result.status
                  });
            }
          },
          formatterFails
            ? () => {
                throw new Error("template bug");
              }
            : undefined
        );
        const store = new InMemoryChallengeStore();
        const service = createOtpService({
          delivery,
          policy: { maxVerifyAttempts: 3, otpLength: 6, ttlSeconds: 600 },
          signer: hmacOtpSigner({ secret: "delivery-secret" }),
          store
        });

        const error: unknown = await service
          .generateChallenge({ channel, purpose: "LOGIN", recipient: recipients[channel] })
          .then(() => null, (reason: unknown) => reason);

        const rejected = result.kind !== "network error" && result.status >= 300;
        const couldBeDelivered = !formatterFails && !rejected;
        expect(requests).toBe(formatterFails ? 0 : 1);
        expect(store.list()).toHaveLength(couldBeDelivered ? 1 : 0);
        if (error !== null) {
          expect(error).toBeInstanceOf(OtpDeliveryError);
          expect(error).toHaveProperty("deliveryOutcome", couldBeDelivered ? "OUTCOME_UNKNOWN" : "DEFINITIVE_FAILURE");
        } else {
          expect(couldBeDelivered).toBe(true);
        }
      }),
      { numRuns: 300 }
    );
  });
});
