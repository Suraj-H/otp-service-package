import express from "express";
import type { Express, RequestHandler } from "express";

import { createOtpService, hmacOtpSigner, type OtpService } from "@otp-service/core";
import { createGenerateChallengeHandler, createVerifyChallengeHandler } from "@otp-service/express";
import { InMemoryChallengeStore, RecordingDelivery, createDeterministicOtpGenerator } from "@otp-service/testkit";

export interface CreateExampleExpressAppOptions {
  otpValues?: readonly string[];
}

export interface ExampleExpressApp {
  app: Express;
  delivery: RecordingDelivery;
  generateHandler: RequestHandler;
  otpService: OtpService;
  verifyHandler: RequestHandler;
}

export function createExampleExpressApp(options: CreateExampleExpressAppOptions = {}): ExampleExpressApp {
  const app = express();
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
  const generateHandler = createGenerateChallengeHandler({ otpService });
  // The phone number or email address of each session. A real app keeps this in its session store.
  const sessions = new Map<string, string>();
  const verifyHandler = createVerifyChallengeHandler({
    // Log in the recipient that the library verified, never one from the request.
    onVerified: ({ purpose, recipient }, _request, response) => {
      if (purpose === "LOGIN") {
        const sessionId = crypto.randomUUID();
        sessions.set(sessionId, recipient);
        // Add `secure: true` when you use HTTPS.
        response.cookie("session", sessionId, { httpOnly: true, sameSite: "lax" });
      }
    },
    otpService
  });

  app.use(express.json());
  app.post("/otp/generate", generateHandler);
  app.post("/otp/verify", verifyHandler);
  app.get("/me", (request, response) => {
    const sessionId = /\bsession=([^;]+)/.exec(request.headers.cookie ?? "")?.[1];
    const recipient = sessions.get(sessionId ?? "");
    response.status(recipient === undefined ? 401 : 200).json({ recipient });
  });
  app.get("/otp/debug/deliveries", (_request, response) => {
    response.json({
      deliveries: delivery.requests
    });
  });

  return {
    app,
    delivery,
    generateHandler,
    otpService,
    verifyHandler
  };
}
