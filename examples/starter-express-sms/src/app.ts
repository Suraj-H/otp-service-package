import express from "express";
import type { Express, RequestHandler } from "express";

import { createGenerateChallengeHandler, createVerifyChallengeHandler } from "@otp-service/express";
import { createTwilioSmsOtpService, type RedisStoreClient, type TwilioHttpClient } from "@otp-service/starter";

export interface CreateStarterExpressAppOptions {
  otpValues?: readonly string[];
}

export interface ExampleStarterExpressApp {
  app: Express;
  deliveryRequests: TwilioSmsRequest[];
  generateHandler: RequestHandler;
  verifyHandler: RequestHandler;
}

export interface TwilioSmsRequest {
  body: {
    body: string | null;
    from: string | null;
    to: string | null;
  };
  headers: Record<string, string>;
  url: string;
}

export function createStarterExpressApp(
  options: CreateStarterExpressAppOptions = {}
): ExampleStarterExpressApp {
  const app = express();
  const redis = new MemoryRedisClient();
  const twilio = new RecordingTwilioHttpClient();
  const otpValues = [...(options.otpValues ?? ["123456", "654321", "111111"])];
  const otpService = createTwilioSmsOtpService({
    challengeIdGenerator: () => crypto.randomUUID(),
    otpGenerator: () => {
      const otp = otpValues.shift();
      if (otp === undefined) {
        throw new Error("No OTP values remaining for the starter example.");
      }

      return otp;
    },
    redis: {
      client: redis,
      keyPrefix: "starter-example"
    },
    signerSecret: process.env.OTP_SECRET ?? "development-secret",
    twilio: {
      accountSid: "ACstarter",
      authToken: "starter-token",
      from: "+15550000000",
      httpClient: twilio
    }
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
      deliveries: twilio.requests
    });
  });

  return {
    app,
    deliveryRequests: twilio.requests,
    generateHandler,
    verifyHandler
  };
}

class MemoryRedisClient implements RedisStoreClient {
  private readonly records = new Map<string, string>();

  del(key: string): Promise<number> {
    const deleted = this.records.delete(key);
    return Promise.resolve(deleted ? 1 : 0);
  }

  // Does in memory what the scripts of @otp-service/redis-store do in Redis, without the expiry
  // and without the send limit. With a real Redis client, both work.
  eval(_script: string, options: { arguments: string[]; keys: string[] }): Promise<unknown> {
    const key = options.keys[0] ?? "";
    if (key.startsWith("starter-example-sends:")) {
      return Promise.resolve(0);
    }

    const [newValue] = options.arguments;
    if (newValue !== undefined) {
      this.records.set(key, newValue);
      return Promise.resolve("OK");
    }

    const value = this.records.get(key);
    if (value === undefined) {
      return Promise.resolve(null);
    }

    const record = JSON.parse(value) as { attemptsRemaining: number };
    record.attemptsRemaining = Math.max(0, record.attemptsRemaining - 1);
    this.records.set(key, JSON.stringify(record));
    return Promise.resolve(value);
  }
}

class RecordingTwilioHttpClient implements TwilioHttpClient {
  readonly requests: TwilioSmsRequest[] = [];

  post(
    url: string,
    input: {
      body: URLSearchParams;
      headers: Record<string, string>;
    }
  ): Promise<{ json(): Promise<unknown>; status: number }> {
    this.requests.push({
      body: {
        body: input.body.get("Body"),
        from: input.body.get("From"),
        to: input.body.get("To")
      },
      headers: structuredClone(input.headers),
      url
    });

    return Promise.resolve({
      json: () =>
        Promise.resolve({
          sid: `SM${this.requests.length}`
        }),
      status: 201
    });
  }
}
