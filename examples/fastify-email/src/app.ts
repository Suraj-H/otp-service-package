import Fastify from "fastify";
import type { FastifyInstance } from "fastify";

import { createOtpService, hmacOtpSigner, type OtpService } from "@otp-service/core";
import {
  createGenerateChallengeHandler,
  createVerifyChallengeHandler,
  fastifyOtpErrorHandler
} from "@otp-service/fastify";
import { InMemoryChallengeStore, RecordingDelivery, createDeterministicOtpGenerator } from "@otp-service/testkit";

export interface CreateExampleFastifyAppOptions {
  otpValues?: readonly string[];
}

export interface ExampleFastifyApp {
  app: FastifyInstance;
  delivery: RecordingDelivery;
  otpService: OtpService;
}

export function createExampleFastifyApp(
  options: CreateExampleFastifyAppOptions = {}
): ExampleFastifyApp {
  const app = Fastify();
  const delivery = new RecordingDelivery();
  const generator = createDeterministicOtpGenerator(options.otpValues ?? ["123456", "654321", "111111"]);
  const otpService = createOtpService({
    challengeIdGenerator: () => crypto.randomUUID(),
    delivery,
    otpGenerator: () => generator.nextOtp(),
    policy: {
      maxVerifyAttempts: 3,
      otpLength: 6,
      ttlSeconds: 600
    },
    signer: hmacOtpSigner({
      secret: process.env.OTP_SECRET ?? "development-secret"
    }),
    store: new InMemoryChallengeStore()
  });

  // The phone number or email address of each session. A real app keeps this in its session store.
  const sessions = new Map<string, string>();

  app.setErrorHandler(fastifyOtpErrorHandler);
  app.post("/otp/generate", createGenerateChallengeHandler({ otpService }));
  app.post("/otp/verify", createVerifyChallengeHandler({
    // Log in the recipient that the library verified, never one from the request.
    onVerified: ({ purpose, recipient }, _request, reply) => {
      if (purpose === "LOGIN") {
        const sessionId = crypto.randomUUID();
        sessions.set(sessionId, recipient);
        // Add `Secure` when you use HTTPS.
        reply.header("set-cookie", `session=${sessionId}; Path=/; HttpOnly; SameSite=Lax`);
      }
    },
    otpService
  }));
  app.get("/me", (request, reply) => {
    const sessionId = /\bsession=([^;]+)/.exec(request.headers.cookie ?? "")?.[1];
    const recipient = sessions.get(sessionId ?? "");
    return reply.status(recipient === undefined ? 401 : 200).send({ recipient });
  });
  app.get("/otp/debug/deliveries", () => ({
    deliveries: delivery.requests
  }));

  return {
    app,
    delivery,
    otpService
  };
}
