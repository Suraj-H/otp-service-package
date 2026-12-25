import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { createClient } from "redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createResendEmailOtpService, createTwilioSmsOtpService, type OtpService } from "@otp-service/starter";

// Real network errors differ from the ones that a fake client throws, so these tests use real sockets.
const url = process.env.REDIS_URL;

type Answer = (response: ServerResponse) => unknown;

const json = { "content-type": "application/json" };
const status = (code: number, body = "{}"): Answer => (response) => response.writeHead(code, json).end(body);

/** The provider reads the message and sends it, and then this happens. */
const failuresAfterTheSend: Array<[string, Answer]> = [
  ["408", status(408)],
  ["409", status(409)],
  ["500", status(500)],
  ["502 with an HTML body", status(502, "<html>")],
  ["503", status(503)],
  ["504", status(504)],
  ["201 with broken JSON", status(201, '{"sid":')],
  ["201 without a message ID", status(201)],
  ["201 with a body that stops", (response) => {
    response.writeHead(201, { ...json, "content-length": "99" }).write("{", () => response.destroy());
  }],
  ["a broken connection", (response) => response.destroy()],
  ["no answer before the timeout", () => undefined],
  ["no end of the body before the timeout", (response) => response.writeHead(201, json).write("{")]
];

const refusals: Array<[string, Answer]> = [
  ["400", status(400)],
  ["401", status(401)],
  ["403", status(403)],
  ["422", status(422)],
  ["429", status(429)],
  ["429 with an HTML body", status(429, "<html>")]
];

describe.skipIf(url === undefined && process.env.CI === undefined)("delivery failures with real HTTP and a real Redis", () => {
  const redis = createClient({ url: url ?? "redis://localhost:6379" });
  const prefix = `otp-delivery-test:${randomUUID()}`;
  let messages: string[] = [];
  let answer: Answer = status(201);
  const provider = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      messages.push(body);
      answer(response);
    });
  });
  let providerUrl = "";
  let closedUrl = "";

  beforeAll(async () => {
    await redis.connect();
    providerUrl = await listen(provider);
    const closed = createServer();
    closedUrl = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
  });

  afterAll(async () => {
    provider.closeAllConnections();
    provider.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length > 0) {
      await redis.del(keys);
    }
    await redis.close();
  });

  describe.each(["sms", "email"] as const)("%s", (channel) => {
    it.each(failuresAfterTheSend)("the code works after %s", async (_name, failure) => {
      const errors: unknown[] = [];
      const { generate, service } = start(channel, failure, providerUrl, errors);

      const result = await generate();
      if (result.status !== "CHALLENGE_CREATED") {
        throw new Error(`Unexpected status ${result.status}`);
      }

      expect(errors).toEqual([expect.objectContaining({ deliveryOutcome: "OUTCOME_UNKNOWN" })]);
      expect(messages).toHaveLength(1);
      const otp = /OTP is (\d{6})/.exec(messages[0]?.replaceAll("+", " ") ?? "")?.[1] ?? "";
      await expect(service.verifyChallenge({ challengeId: result.challengeId, otp })).resolves.toMatchObject({ status: "VERIFIED" });
    });

    it.each(refusals)("no challenge stays after %s", async (_name, refusal) => {
      const { countChallenges, generate } = start(channel, refusal, providerUrl);
      await expect(generate()).rejects.toMatchObject({ deliveryOutcome: "DEFINITIVE_FAILURE" });
      await expect(countChallenges()).resolves.toBe(0);
    });

    it("no challenge stays when there is no connection to the provider", async () => {
      // `localhost` can be two addresses. Then the error is an AggregateError.
      for (const baseUrl of [closedUrl, closedUrl.replace("127.0.0.1", "localhost"), "http://provider.invalid"]) {
        const { countChallenges, generate } = start(channel, status(201), baseUrl);
        await expect(generate(), baseUrl).rejects.toMatchObject({ deliveryOutcome: "DEFINITIVE_FAILURE" });
        await expect(countChallenges()).resolves.toBe(0);
      }
      expect(messages).toEqual([]);
    });
  });

  function start(channel: "email" | "sms", nextAnswer: Answer, apiBaseUrl: string, errors: unknown[] = []) {
    answer = nextAnswer;
    messages = [];
    const keyPrefix = `${prefix}:${randomUUID()}`;
    const options = {
      onDeliveryUnknown: (error: unknown) => void errors.push(error),
      redis: { client: redis, keyPrefix },
      signerSecret: "delivery-secret"
    };
    const httpClient = {
      post: (target: string, input: { body: string | URLSearchParams; headers: Record<string, string> }) =>
        fetch(target, { ...input, method: "POST", signal: AbortSignal.timeout(300) })
    };
    const service: OtpService =
      channel === "sms"
        ? createTwilioSmsOtpService({ ...options, twilio: { accountSid: "AC1", apiBaseUrl, authToken: "token", from: "+15550000000", httpClient } })
        : createResendEmailOtpService({ ...options, resend: { apiBaseUrl, apiKey: "key", from: "otp@example.com", httpClient } });

    return {
      countChallenges: async () => (await redis.keys(`${keyPrefix}:*`)).length,
      generate: () =>
        service.generateChallenge({ channel, purpose: "LOGIN", recipient: channel === "sms" ? "+15551234567" : "user@example.com" }),
      service
    };
  }
});

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
