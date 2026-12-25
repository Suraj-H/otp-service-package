import "reflect-metadata";

import {
  Body,
  Controller,
  Inject,
  Module,
  Post,
  Res,
  UnprocessableEntityException,
  type Type,
  type DynamicModule,
  type Provider
} from "@nestjs/common";

import type {
  GenerateChallengeInput,
  GenerateChallengeResult,
  OtpService,
  VerifyChallengeInput,
  VerifyChallengeResult
} from "@otp-service/core";

export const OTP_SERVICE_TOKEN = Symbol("OTP_SERVICE_TOKEN");

export interface CreateNestOtpModuleOptions {
  otpService: OtpService;
  pathPrefix?: string;
}

/** The part of the HTTP response that the controller uses. Express and Fastify responses both have it. */
export interface NestOtpResponse {
  header(name: string, value: string): unknown;
  status(statusCode: number): unknown;
}

export interface NestOtpController {
  generateChallenge(body: unknown, response: NestOtpResponse): Promise<GenerateChallengeResult>;
  verifyChallenge(body: unknown, response: NestOtpResponse): Promise<VerifyChallengeResult>;
}

export type NestOtpControllerClass = Type<NestOtpController>;

export function createNestOtpModule(options: CreateNestOtpModuleOptions): DynamicModule {
  const controller = createOtpController(options.pathPrefix ?? "otp");
  const provider: Provider = {
    provide: OTP_SERVICE_TOKEN,
    useValue: options.otpService
  };

  @Module({
    controllers: [controller],
    providers: [provider],
    exports: [provider]
  })
  class OtpModule {}

  return {
    controllers: [controller],
    exports: [provider],
    module: OtpModule,
    providers: [provider]
  };
}

export function createOtpController(pathPrefix = "otp"): NestOtpControllerClass {
  @Controller(pathPrefix)
  class OtpController implements NestOtpController {
    constructor(@Inject(OTP_SERVICE_TOKEN) public readonly otpService: OtpService) {}

    @Post("generate")
    async generateChallenge(
      @Body() body: unknown,
      @Res({ passthrough: true }) response: NestOtpResponse
    ): Promise<GenerateChallengeResult> {
      const input = mapGenerateChallengeBody(body);
      const result = await this.otpService.generateChallenge(input).catch((error: unknown) => {
        throw toValidationError(error);
      });
      if (result.status === "SEND_LIMIT_EXCEEDED") {
        response.status(429);
        response.header("retry-after", String(result.retryAfterSeconds));
      }

      return result;
    }

    @Post("verify")
    async verifyChallenge(
      @Body() body: unknown,
      @Res({ passthrough: true }) response: NestOtpResponse
    ): Promise<VerifyChallengeResult> {
      const input = mapVerifyChallengeBody(body);
      const result = await this.otpService.verifyChallenge(input);
      // Without this, Nest answers every POST with 201, also for a wrong OTP.
      response.status(statusCodeForVerifyResult(result));
      return result;
    }
  }

  return OtpController;
}

/**
 * A delivery adapter uses these codes when it refuses a value from the request, before it sends anything.
 * So this is a client error, not a server error. The check is on the code, because an app can have two
 * copies of core, and then `instanceof` fails.
 */
const REFUSED_INPUT_MESSAGES = new Map<unknown, string>([
  ["INVALID_RECIPIENT", "Generate challenge recipient format is not valid for the channel."],
  ["UNSUPPORTED_CHANNEL", "Generate challenge channel is not supported."]
]);

function toValidationError(error: unknown): unknown {
  const isDeliveryError = error instanceof Error && error.name === "OtpDeliveryError" && "code" in error;
  const message = isDeliveryError ? REFUSED_INPUT_MESSAGES.get(error.code) : undefined;
  return message === undefined ? error : new UnprocessableEntityException({ error: { code: "VALIDATION_ERROR", message } });
}

function mapGenerateChallengeBody(body: unknown): GenerateChallengeInput {
  const record = requireObject(body, "Generate challenge body must be an object.");
  return {
    channel: requireChannel(record.channel),
    purpose: requireTrimmedString(record.purpose, "Generate challenge purpose must be a non-empty string."),
    recipient: requireTrimmedString(record.recipient, "Generate challenge recipient must be a non-empty string.")
  };
}

function mapVerifyChallengeBody(body: unknown): VerifyChallengeInput {
  const record = requireObject(body, "Verify challenge body must be an object.");
  return {
    challengeId: requireTrimmedString(
      record.challengeId,
      "Verify challenge challengeId must be a non-empty string."
    ),
    otp: requireTrimmedString(record.otp, "Verify challenge otp must be a non-empty string.")
  };
}

function requireObject(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new UnprocessableEntityException({
      error: {
        code: "VALIDATION_ERROR",
        message
      }
    });
  }

  return value as Record<string, unknown>;
}

function requireTrimmedString(value: unknown, message: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new UnprocessableEntityException({
      error: {
        code: "VALIDATION_ERROR",
        message
      }
    });
  }

  return value.trim();
}

function requireChannel(value: unknown): GenerateChallengeInput["channel"] {
  if (value === "sms" || value === "email") {
    return value;
  }

  throw new UnprocessableEntityException({
    error: {
      code: "VALIDATION_ERROR",
      message: "Generate challenge channel must be either sms or email."
    }
  });
}

function statusCodeForVerifyResult(result: VerifyChallengeResult): number {
  switch (result.status) {
    case "VERIFIED":
      return 200;
    case "INVALID":
      return 400;
    case "EXPIRED":
      return 410;
    case "ATTEMPTS_EXCEEDED":
      return 429;
  }
}
