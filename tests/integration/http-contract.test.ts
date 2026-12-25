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
    const generated = await post(name, "generate", { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });
    expect(generated).toMatchObject({ body: { status: "CHALLENGE_CREATED" }, status: 201 });

    const { challengeId, otp } = delivery.lastRequest();
    const wrong = { challengeId, otp: "wrong" };
    expect(await post(name, "verify", wrong)).toMatchObject({ body: { status: "INVALID" }, status: 400 });
    expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ body: { status: "VERIFIED" }, status: 200 });
    expect(await post(name, "verify", { challengeId, otp })).toMatchObject({ body: { status: "EXPIRED" }, status: 410 });

    await post(name, "generate", { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" });
    const second = { challengeId: delivery.lastRequest().challengeId, otp: "wrong" };
    await post(name, "verify", second);
    expect(await post(name, "verify", second)).toMatchObject({ body: { status: "ATTEMPTS_EXCEEDED" }, status: 429 });
  });

  it("is the same in every framework for any JSON object", async () => {
    const text = fc.oneof(fc.string(), fc.constantFrom("sms", "email", " "), fc.jsonValue({ maxDepth: 1 }));
    // Some fields are always missing or wrong here, so no request creates a challenge.
    const body = fc.oneof(
      fc.record({ channel: text, purpose: text, recipient: fc.constantFrom("", " ", null, 1) }, { requiredKeys: [] }),
      fc.record({ challengeId: text, otp: text }, { requiredKeys: [] }),
      fc.array(text, { maxLength: 2 })
    );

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

  async function post(name: string, route: string, body: unknown): Promise<{ body: unknown; status: number }> {
    const response = await fetch(`${apps.get(name)?.url}/otp/${route}`, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    return { body: await response.json(), status: response.status };
  }
});
