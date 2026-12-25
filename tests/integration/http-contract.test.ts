import "reflect-metadata";

import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import express from "express";
import * as fc from "fast-check";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOtpService, hmacOtpSigner, type OtpService } from "@otp-service/core";
import * as expressOtp from "@otp-service/express";
import * as fastifyOtp from "@otp-service/fastify";
import { createNestOtpModule } from "@otp-service/nest";
import { createResendEmailProvider } from "@otp-service/provider-email-resend";
import { createTwilioSmsProvider } from "@otp-service/provider-sms-twilio";
import { InMemoryChallengeStore, RecordingDelivery } from "@otp-service/testkit";

interface RunningApp {
  close(): Promise<unknown>;
  url: string;
}

/** Every supported framework must give the same HTTP answers. Add a new framework package here. */
const frameworks: Record<string, (otpService: OtpService) => Promise<RunningApp>> = {
  express: async (otpService) => {
    const app = express();
    app.use(express.json());
    app.post("/otp/generate", expressOtp.createGenerateChallengeHandler({ otpService }));
    app.post("/otp/verify", expressOtp.createVerifyChallengeHandler({ otpService }));
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    return {
      close: () => new Promise((resolve) => server.close(resolve)),
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    };
  },
  fastify: async (otpService) => {
    const app = Fastify();
    app.setErrorHandler(fastifyOtp.fastifyOtpErrorHandler);
    app.post("/otp/generate", fastifyOtp.createGenerateChallengeHandler({ otpService }));
    app.post("/otp/verify", fastifyOtp.createVerifyChallengeHandler({ otpService }));
    return { close: () => app.close(), url: await app.listen({ host: "127.0.0.1", port: 0 }) };
  },
  "nest on express": async (otpService) => {
    const app = await NestFactory.create(createNestOtpModule({ otpService }), { logger: false });
    await app.listen(0, "127.0.0.1");
    return { close: () => app.close(), url: await app.getUrl() };
  },
  "nest on fastify": async (otpService) => {
    const app = await NestFactory.create(createNestOtpModule({ otpService }), new FastifyAdapter(), { logger: false });
    await app.listen(0, "127.0.0.1");
    return { close: () => app.close(), url: await app.getUrl() };
  }
};

describe("HTTP contract", () => {
  const delivery = new RecordingDelivery();
  const otpService = createOtpService({
    delivery,
    policy: { maxVerifyAttempts: 2, otpLength: 6, ttlSeconds: 600 },
    signer: hmacOtpSigner({ secret: "http-secret" }),
    store: new InMemoryChallengeStore()
  });
  const apps = new Map<string, RunningApp>();

  beforeAll(async () => {
    for (const [name, start] of Object.entries(frameworks)) {
      apps.set(name, await start(otpService));
    }
  });

  afterAll(async () => {
    await Promise.all([...apps.values()].map((app) => app.close()));
  });

  it.each(Object.keys(frameworks))("%s maps each verify result to its own status code", async (name) => {
    const request = { channel: "sms", purpose: "LOGIN", recipient: `verify on ${name}` };
    const generated = await post(name, "generate", request);
    expect(generated).toMatchObject({ body: { status: "CHALLENGE_CREATED" }, status: 201 });

    const { challengeId, otp } = delivery.lastRequest();
    const wrong = { challengeId, otp: "wrong" };
    expect(await post(name, "verify", wrong)).toMatchObject({ body: { status: "INVALID" }, status: 400 });
    expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ body: { status: "VERIFIED" }, status: 200 });
    expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ body: { status: "EXPIRED" }, status: 410 });

    await post(name, "generate", request);
    const second = { challengeId: delivery.lastRequest().challengeId, otp: "wrong" };
    await post(name, "verify", second);
    expect(await post(name, "verify", second)).toMatchObject({ body: { status: "ATTEMPTS_EXCEEDED" }, status: 429 });
  });

  it.each(Object.keys(frameworks))("%s gives the challenge ID when the provider can have sent the code before it failed", async (name) => {
    let otp = "";
    const service = createOtpService({
      delivery: {
        sendChallenge: (request) => {
          otp = request.otp;
          return Promise.reject(new Error("socket hang up"));
        }
      },
      onDeliveryUnknown: () => undefined,
      policy: { maxVerifyAttempts: 3, otpLength: 6, ttlSeconds: 600 },
      signer: hmacOtpSigner({ secret: "http-secret" }),
      store: new InMemoryChallengeStore()
    });
    const app = `${name} after a broken connection`;
    apps.set(app, await (frameworks[name] as (typeof frameworks)[string])(service));

    const { body, status } = await post(app, "generate", { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });
    expect(status).toBe(201);
    // The client gets the same fields as always, and nothing from the error.
    expect(Object.keys(body as object).sort()).toEqual(["challengeId", "expiresAt", "status"]);
    const { challengeId } = body as { challengeId: string };
    expect(await post(app, "verify", { challengeId, otp })).toMatchObject({ body: { status: "VERIFIED" }, status: 200 });
  });

  it.each(Object.keys(frameworks))("%s sends 3 codes to one recipient, and then answers 429", async (name) => {
    const recipient = `limit on ${name}`;
    const sentBefore = delivery.requests.length;
    const answers = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        // The client controls every field, so a new purpose or channel must not give new sends.
        post(name, "generate", { channel: index % 2 ? "sms" : "email", purpose: `LOGIN${index}`, recipient })
      )
    );

    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(3);
    expect(delivery.requests.length - sentBefore).toBe(3);
    const refused = answers.filter((answer) => answer.status === 429);
    expect(refused).toHaveLength(27);
    for (const { body, retryAfter } of refused) {
      expect(body).toEqual({ retryAfterSeconds: Number(retryAfter), status: "SEND_LIMIT_EXCEEDED" });
      expect(Number(retryAfter)).toBeGreaterThan(590);
      expect(Number(retryAfter)).toBeLessThanOrEqual(600);
    }
  });

  it.each(Object.keys(frameworks))("%s answers 422 when the provider refuses the recipient or the channel", async (name) => {
    let requests = 0;
    const httpClient = {
      post: () => {
        requests += 1;
        return Promise.resolve({ json: () => Promise.resolve({ id: "email_1", sid: "SM1" }), status: 200 });
      }
    };
    const cases = [
      {
        channel: "sms",
        delivery: createTwilioSmsProvider({ accountSid: "AC1", authToken: "token", from: "+15550000000", httpClient }),
        otherChannel: "email",
        refused: ["+1 555 123 4567", "5551234567", "user@example.com"],
        valid: "+15551234567"
      },
      {
        channel: "email",
        delivery: createResendEmailProvider({ apiKey: "key", from: "otp@example.com", httpClient }),
        otherChannel: "sms",
        refused: ["User <user@example.com>", "user@example", "+15551234567"],
        valid: "user@example.com"
      }
    ];

    for (const { channel, delivery, otherChannel, refused, valid } of cases) {
      const store = new InMemoryChallengeStore();
      const app = `${name} with ${channel}`;
      const policy = { maxVerifyAttempts: 3, otpLength: 6, ttlSeconds: 600 };
      const service = createOtpService({ delivery, policy, signer: hmacOtpSigner({ secret: "http-secret" }), store });
      const start = frameworks[name];
      if (start === undefined) {
        throw new Error(`Unknown framework ${name}`);
      }
      apps.set(app, await start(service));

      const requestsBefore = requests;
      for (const recipient of refused) {
        expect(await post(app, "generate", { channel, purpose: "LOGIN", recipient })).toMatchObject({
          body: { error: { code: "VALIDATION_ERROR", message: "Generate challenge recipient format is not valid for the channel." } },
          status: 422
        });
      }
      expect(await post(app, "generate", { channel: otherChannel, purpose: "LOGIN", recipient: valid })).toMatchObject({
        body: { error: { code: "VALIDATION_ERROR", message: "Generate challenge channel is not supported." } },
        status: 422
      });
      expect(requests).toBe(requestsBefore);
      expect(store.list()).toEqual([]);

      expect(await post(app, "generate", { channel, purpose: "LOGIN", recipient: valid })).toMatchObject({ status: 201 });
      expect(requests).toBe(requestsBefore + 1);
    }
  });

  it.each(Object.keys(frameworks))("%s still answers 500 when the provider fails", async (name) => {
    const start = frameworks[name];
    if (start === undefined) {
      throw new Error(`Unknown framework ${name}`);
    }
    const delivery = createTwilioSmsProvider({
      accountSid: "AC1",
      authToken: "token",
      from: "+15550000000",
      httpClient: { post: () => Promise.resolve({ json: () => Promise.resolve({}), status: 401 }) }
    });
    const policy = { maxVerifyAttempts: 3, otpLength: 6, ttlSeconds: 600 };
    const service = createOtpService({ delivery, policy, signer: hmacOtpSigner({ secret: "http-secret" }), store: new InMemoryChallengeStore() });
    const app = `${name} with a failing provider`;
    apps.set(app, await start(service));

    const response = await fetch(`${apps.get(app)?.url}/otp/generate`, {
      body: JSON.stringify({ channel: "sms", purpose: "LOGIN", recipient: "+15551234567" }),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    expect(response.status).toBe(500);
  });

  // Fastify refuses these keys before our code runs, to stop prototype pollution. The other body parsers accept them.
  it.each(Object.keys(frameworks))("%s refuses a body with a prototype key", async (name) => {
    const sentBefore = delivery.requests.length;
    const status = name.endsWith("fastify") ? 400 : 422;
    for (const purpose of [{ ["__proto__"]: 0 }, { constructor: { prototype: 0 } }]) {
      const request = { channel: "sms", purpose, recipient: `prototype key on ${name}` };
      expect(await post(name, "generate", request)).toMatchObject({ status });
    }
    expect(delivery.requests).toHaveLength(sentBefore);
  });

  it("is the same in every framework for any JSON object without a prototype key", async () => {
    const text = fc.oneof(fc.string(), fc.constantFrom("sms", "email", " "), fc.jsonValue({ maxDepth: 1 }));
    // Some fields are always missing or wrong here, so no request creates a challenge.
    const body = fc.oneof(
      fc.record({ channel: text, purpose: text, recipient: fc.constantFrom("", " ", null, 1) }, { requiredKeys: [] }),
      fc.record({ challengeId: text, otp: text }, { requiredKeys: [] }),
      fc.array(text, { maxLength: 2 })
    ).filter((payload) => !JSON.stringify(payload).includes('"__proto__":'));

    await fc.assert(
      fc.asyncProperty(fc.constantFrom("generate", "verify"), body, async (route, payload) => {
        const answers = await Promise.all(Object.keys(frameworks).map((name) => post(name, route, payload)));
        for (const answer of answers) {
          expect(answer).toEqual(answers[0]);
        }
      }),
      { numRuns: 200 }
    );
  });

  async function post(name: string, route: string, body: unknown): Promise<{ body: unknown; retryAfter: string | null; status: number }> {
    const response = await fetch(`${apps.get(name)?.url}/otp/${route}`, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    return {
      body: await response.json(),
      retryAfter: response.headers.get("retry-after"),
      status: response.status
    };
  }
});
