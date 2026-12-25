import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createOtpService,
  hmacOtpSigner,
  OtpDeliveryError,
  type CreateOtpServiceOptions,
  type OtpDelivery
} from "@otp-service/core";
import { createResendEmailProvider } from "@otp-service/provider-email-resend";
import { createTwilioSmsProvider } from "@otp-service/provider-sms-twilio";
import { InMemoryChallengeStore } from "@otp-service/testkit";

interface FakeHttpClient {
  post(url: string, input: { body: string | URLSearchParams }): Promise<{ json(): Promise<unknown>; status: number }>;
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

const networkError = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
const anyBody = fc.oneof(
  fc.constant({ id: "email_1", sid: "SM1" }),
  fc.record({ id: fc.string(), sid: fc.string() }),
  fc.jsonValue(),
  fc.constant(new Error("unreadable body"))
);

// The provider refuses the request here, so it sends nothing. The statuses are in docs/guides/delivery-failures.md.
const refusal = fc.oneof(
  fc.record({ body: anyBody, status: fc.integer({ max: 499, min: 400 }).filter((status) => status !== 408 && status !== 409) }),
  fc.constantFrom("ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT").map(networkError)
).map((answer) => ({ answer, refused: true, sent: false }));

// Here the message can be sent or not, and the answer does not say which.
const anyOtherAnswer = fc.record({
  answer: fc.oneof(
    fc.record({
      body: anyBody,
      status: fc.oneof(fc.integer({ max: 399, min: 200 }), fc.integer({ max: 599, min: 500 }), fc.constantFrom(408, 409))
    }),
    fc.constantFrom("ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT").map(networkError),
    fc.constant(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
  ),
  refused: fc.constant(false),
  sent: fc.boolean()
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(["sms", "email"] as const)("generateChallenge with the %s provider", (channel) => {
  it("lets the user verify every code that was sent, and stores nothing after a refusal", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(refusal, anyOtherAnswer), async ({ answer, refused, sent }) => {
        const inbox: string[] = [];
        let requests = 0;
        const unknown: unknown[] = [];
        const { service, store } = setup(
          providers[channel]({
            post: (_url, { body }) => {
              requests += 1;
              if (sent) {
                inbox.push(/OTP is (\d+)/.exec(String(body).replaceAll("+", " "))?.[1] ?? "no code");
              }
              return answer instanceof Error
                ? Promise.reject(answer)
                : Promise.resolve({
                    json: () => (answer.body instanceof Error ? Promise.reject(answer.body) : Promise.resolve(answer.body)),
                    status: answer.status
                  });
            }
          }),
          { onDeliveryUnknown: (...input) => void unknown.push(input) }
        );

        const result = await generate(service, channel).catch((error: unknown) => error);

        // One request only, so the user never gets a second message.
        expect(requests).toBe(1);
        if (refused) {
          expect(result).toBeInstanceOf(OtpDeliveryError);
          expect(result).toHaveProperty("deliveryOutcome", "DEFINITIVE_FAILURE");
          expect(store.list()).toEqual([]);
          expect(unknown).toEqual([]);
          return;
        }

        expect(result).toEqual({ challengeId: "id-1", expiresAt: expect.any(Date) as Date, status: "CHALLENGE_CREATED" });
        const messageId =
          !(answer instanceof Error) && answer.status < 300 && isObject(answer.body)
            ? answer.body[channel === "sms" ? "sid" : "id"]
            : undefined;
        const accepted = typeof messageId === "string" && messageId.trim() !== "";
        expect(unknown).toEqual(accepted ? [] : [[expect.objectContaining({ deliveryOutcome: "OUTCOME_UNKNOWN" }), "id-1"]]);
        for (const otp of inbox) {
          await expect(service.verifyChallenge({ challengeId: "id-1", otp })).resolves.toMatchObject({ status: "VERIFIED" });
        }
      }),
      { numRuns: 1000 }
    );
  });

  it("sends and stores nothing when the message formatter fails", async () => {
    const post = vi.fn();
    const { service, store } = setup(
      providers[channel]({ post }, () => {
        throw new Error("template bug");
      })
    );

    await expect(generate(service, channel)).rejects.toMatchObject({ code: "MESSAGE_FORMAT_ERROR" });
    expect(post).not.toHaveBeenCalled();
    expect(store.list()).toEqual([]);
  });

  it.each([401, 500])("counts a send that got the status %i, so failures cannot flood the provider", async (status) => {
    const post = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({}), status }));
    const { service } = setup(providers[channel]({ post }), { onDeliveryUnknown: () => undefined });

    for (let index = 0; index < 3; index += 1) {
      await generate(service, channel).catch(() => undefined);
    }

    await expect(generate(service, channel)).resolves.toMatchObject({ status: "SEND_LIMIT_EXCEEDED" });
    expect(post).toHaveBeenCalledTimes(3);
  });
});

describe("generateChallenge with a custom delivery adapter", () => {
  it("returns the challenge ID after any error that is not a definitive failure", async () => {
    await fc.assert(
      fc.asyncProperty(fc.anything(), async (reason) => {
        fc.pre((reason as { deliveryOutcome?: unknown } | null)?.deliveryOutcome !== "DEFINITIVE_FAILURE");
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- adapters can throw anything
        const { service } = setup({ sendChallenge: () => Promise.reject(reason) }, { onDeliveryUnknown: () => undefined });
        await expect(generate(service, "sms")).resolves.toMatchObject({ challengeId: "id-1", status: "CHALLENGE_CREATED" });
      })
    );
  });

  it("understands a definitive failure from a second copy of core", async () => {
    const error = Object.assign(new Error("refused"), { deliveryOutcome: "DEFINITIVE_FAILURE" });
    const { service, store } = setup({ sendChallenge: () => Promise.reject(error) });

    await expect(generate(service, "sms")).rejects.toBe(error);
    expect(store.list()).toEqual([]);
  });

  it.each([
    ["no hook", undefined],
    ["a hook that throws", () => { throw new Error("log failed"); }],
    ["a hook that rejects", () => Promise.reject(new Error("log failed"))]
  ])("prints a warning without private data when there is %s", async (_name, onDeliveryUnknown) => {
    const emitWarning = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const { service } = setup(
      { sendChallenge: ({ otp, recipient }) => Promise.reject(new Error(`cannot send ${otp} to ${recipient}`)) },
      onDeliveryUnknown ? { onDeliveryUnknown } : {}
    );

    await expect(generate(service, "sms")).resolves.toMatchObject({ status: "CHALLENGE_CREATED" });
    await vi.waitFor(() => expect(emitWarning).toHaveBeenCalledOnce());
    expect(String(emitWarning.mock.calls[0]?.[0])).toBe(
      "OTP delivery failed (unknown error), but the user can still get the code. Set onDeliveryUnknown to log the error."
    );
  });
});

function setup(delivery: OtpDelivery, options: Pick<CreateOtpServiceOptions, "onDeliveryUnknown"> = {}) {
  const store = new InMemoryChallengeStore();
  const service = createOtpService({
    challengeIdGenerator: () => "id-1",
    delivery,
    policy: { maxVerifyAttempts: 3, otpLength: 6, ttlSeconds: 600 },
    signer: hmacOtpSigner({ secret: "delivery-secret" }),
    store,
    ...options
  });

  return { service, store };
}

function generate(service: ReturnType<typeof createOtpService>, channel: "email" | "sms") {
  return service.generateChallenge({ channel, purpose: "LOGIN", recipient: recipients[channel] });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
