import "reflect-metadata";

import { Controller, Get, Headers, Module, UnauthorizedException } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";

import { createOtpService, hmacOtpSigner } from "@otp-service/core";
import { createNestOtpModule } from "@otp-service/nest";
import { InMemoryChallengeStore, RecordingDelivery, createDeterministicOtpGenerator } from "@otp-service/testkit";

export interface CreateExampleNestAppOptions {
  otpValues?: readonly string[];
}

export interface ExampleNestApp {
  delivery: RecordingDelivery;
  module: DynamicModule;
}

export function createExampleNestApp(options: CreateExampleNestAppOptions = {}): ExampleNestApp {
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

  const otpModule = createNestOtpModule({
    // Log in the recipient that the library verified, never one from the request.
    onVerified: ({ purpose, recipient }, _request, response) => {
      if (purpose === "LOGIN") {
        const sessionId = crypto.randomUUID();
        sessions.set(sessionId, recipient);
        // Add `Secure` when you use HTTPS.
        response.header("set-cookie", `session=${sessionId}; Path=/; HttpOnly; SameSite=Lax`);
      }
    },
    otpService
  });

  @Controller()
  class ProfileController {
    @Get("me")
    me(@Headers("cookie") cookie?: string): { recipient: string } {
      const recipient = sessions.get(/\bsession=([^;]+)/.exec(cookie ?? "")?.[1] ?? "");
      if (recipient === undefined) {
        throw new UnauthorizedException();
      }

      return { recipient };
    }
  }

  @Module({
    controllers: [ProfileController],
    imports: [otpModule]
  })
  class ExampleAppModule {}

  return {
    delivery,
    module: {
      imports: [otpModule],
      module: ExampleAppModule
    }
  };
}
