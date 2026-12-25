import type { RequestHandler } from "express";

import type {
  GenerateChallengeInput,
  OtpService,
  VerifyChallengeInput,
  VerifyChallengeResult
} from "@otp-service/core";

export interface CreateGenerateChallengeHandlerOptions {
  mapBody?: (body: unknown) => GenerateChallengeInput;
  otpService: OtpService;
}

export interface CreateVerifyChallengeHandlerOptions {
  mapBody?: (body: unknown) => VerifyChallengeInput;
  otpService: OtpService;
}

export function createGenerateChallengeHandler(
  options: CreateGenerateChallengeHandlerOptions
): RequestHandler {
  return async (request, response, next) => {
    try {
      const input = (options.mapBody ?? mapGenerateChallengeBody)(request.body);
      const result = await options.otpService.generateChallenge(input).catch((error: unknown) => {
        throw toValidationError(error);
      });
      if (result.status === "SEND_LIMIT_EXCEEDED") {
        response.status(429).header("retry-after", String(result.retryAfterSeconds)).json(result);
        return;
      }

      response.status(201).json(result);
    } catch (error) {
      if (error instanceof ExpressOtpValidationError) {
        response.status(422).json({
          error: {
            code: "VALIDATION_ERROR",
            message: error.message
          }
        });
        return;
      }

      next(error);
    }
  };
}

export function createVerifyChallengeHandler(
  options: CreateVerifyChallengeHandlerOptions
): RequestHandler {
  return async (request, response, next) => {
    try {
      const input = (options.mapBody ?? mapVerifyChallengeBody)(request.body);
      const result = await options.otpService.verifyChallenge(input);
      response.status(statusCodeForVerifyResult(result)).json(result);
    } catch (error) {
      if (error instanceof ExpressOtpValidationError) {
        response.status(422).json({
          error: {
            code: "VALIDATION_ERROR",
            message: error.message
          }
        });
        return;
      }

      next(error);
    }
  };
}

export class ExpressOtpValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpressOtpValidationError";
  }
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
  return message === undefined ? error : new ExpressOtpValidationError(message);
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
    throw new ExpressOtpValidationError(message);
  }

  return value as Record<string, unknown>;
}

function requireTrimmedString(value: unknown, message: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ExpressOtpValidationError(message);
  }

  return value.trim();
}

function requireChannel(value: unknown): GenerateChallengeInput["channel"] {
  if (value === "sms" || value === "email") {
    return value;
  }

  throw new ExpressOtpValidationError("Generate challenge channel must be either sms or email.");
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
