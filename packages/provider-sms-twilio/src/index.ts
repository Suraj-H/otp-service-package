import { Buffer } from "node:buffer";

import { deliveryOutcomeOf, OtpDeliveryError, type DeliveryRequest, type OtpDelivery } from "@otp-service/core";

export interface TwilioHttpClient {
  /** Sends the request one time. Do not retry here: the user can get a second message. Set a timeout. */
  post(
    url: string,
    input: {
      body: URLSearchParams;
      headers: Record<string, string>;
    }
  ): Promise<TwilioHttpResponse>;
}

export interface TwilioHttpResponse {
  json(): Promise<unknown>;
  status: number;
}

export interface CreateTwilioSmsProviderOptions {
  accountSid: string;
  apiBaseUrl?: string;
  from: string;
  httpClient: TwilioHttpClient;
  /** Do not put `purpose` or `recipient` in the text, unless your server sets or checks the value. */
  messageFormatter?: (request: DeliveryRequest) => string;
  authToken: string;
}

interface TwilioSuccessResponse {
  sid: string;
  status?: string;
}

/** The only format that Twilio documents for `To`: no spaces, no punctuation, always a country code. */
const E164_NUMBER = /^\+[1-9]\d{1,14}$/;

export function createTwilioSmsProvider(
  options: CreateTwilioSmsProviderOptions
): OtpDelivery {
  validateOptions(options);

  return {
    async sendChallenge(request) {
      if (request.channel !== "sms") {
        throw new OtpDeliveryError({
          code: "UNSUPPORTED_CHANNEL",
          deliveryOutcome: "DEFINITIVE_FAILURE",
          message: "Twilio SMS provider only supports sms delivery.",
          provider: "twilio",
          retryable: false
        });
      }

      if (!E164_NUMBER.test(request.recipient)) {
        // With a second spelling of one address, a client could pass the send limit.
        throw new OtpDeliveryError({
          code: "INVALID_RECIPIENT",
          deliveryOutcome: "DEFINITIVE_FAILURE",
          message: "Twilio SMS recipient must be an E.164 number, for example +15551234567.",
          provider: "twilio",
          retryable: false
        });
      }

      let body: URLSearchParams;

      try {
        body = new URLSearchParams({
          Body: formatMessage(options, request),
          From: options.from,
          To: request.recipient
        });
      } catch (cause) {
        // Nothing was sent, so this is not a transport error, and a retry gives the same result.
        throw new OtpDeliveryError({
          cause,
          code: "MESSAGE_FORMAT_ERROR",
          deliveryOutcome: "DEFINITIVE_FAILURE",
          message: "Twilio SMS message formatter failed.",
          provider: "twilio",
          retryable: false
        });
      }

      let response: TwilioHttpResponse;

      try {
        response = await options.httpClient.post(buildMessagesUrl(options), {
          body,
          headers: {
            authorization: `Basic ${toBasicAuthToken(options.accountSid, options.authToken)}`,
            "content-type": "application/x-www-form-urlencoded"
          }
        });
      } catch (cause) {
        throw new OtpDeliveryError({
          cause,
          code: "SMS_DELIVERY_TRANSPORT_ERROR",
          deliveryOutcome: deliveryOutcomeOf({ error: cause }),
          message: "Twilio SMS delivery transport failed before provider acceptance was confirmed.",
          provider: "twilio",
          retryable: true
        });
      }

      let payload: unknown;

      try {
        payload = await response.json();
      } catch (cause) {
        throw new OtpDeliveryError({
          cause,
          code: "INVALID_PROVIDER_RESPONSE",
          deliveryOutcome: deliveryOutcomeOf({ status: response.status }),
          message: "Twilio SMS provider returned an unreadable response payload.",
          provider: "twilio",
          retryable: response.status >= 500 || response.status === 429
        });
      }

      if (response.status < 200 || response.status >= 300) {
        throw new OtpDeliveryError({
          cause: payload,
          code: "SMS_DELIVERY_FAILED",
          deliveryOutcome: deliveryOutcomeOf({ status: response.status }),
          message: "Twilio SMS delivery request failed.",
          provider: "twilio",
          retryable: response.status >= 500 || response.status === 429
        });
      }

      assertTwilioSuccessResponse(payload);
    }
  };
}

function assertTwilioSuccessResponse(payload: unknown): asserts payload is TwilioSuccessResponse {
  if (typeof payload !== "object" || payload === null) {
    throw new OtpDeliveryError({
      code: "INVALID_PROVIDER_RESPONSE",
      deliveryOutcome: "OUTCOME_UNKNOWN",
      message: "Twilio SMS provider returned a non-object response.",
      provider: "twilio",
      retryable: false
    });
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.sid !== "string" || record.sid.trim().length === 0) {
    throw new OtpDeliveryError({
      cause: payload,
      code: "INVALID_PROVIDER_RESPONSE",
      deliveryOutcome: "OUTCOME_UNKNOWN",
      message: "Twilio SMS provider response is missing a message SID.",
      provider: "twilio",
      retryable: false
    });
  }
}

function buildMessagesUrl(options: CreateTwilioSmsProviderOptions): string {
  const baseUrl = options.apiBaseUrl ?? "https://api.twilio.com";
  return `${baseUrl}/2010-04-01/Accounts/${options.accountSid}/Messages.json`;
}

/**
 * The default texts use only values that the server makes. `purpose` and `recipient` can come from the client.
 */
function formatMessage(
  options: CreateTwilioSmsProviderOptions,
  request: DeliveryRequest
): string {
  const formatter =
    options.messageFormatter ??
    ((deliveryRequest: DeliveryRequest) =>
      `Your OTP is ${deliveryRequest.otp}. It expires at ${deliveryRequest.expiresAt.toISOString()}.`);

  return formatter(request);
}

function toBasicAuthToken(accountSid: string, authToken: string): string {
  return Buffer.from(`${accountSid}:${authToken}`, "utf8").toString("base64");
}

function validateOptions(options: CreateTwilioSmsProviderOptions): void {
  if (options.accountSid.trim().length === 0) {
    throw new Error("Twilio accountSid must not be empty.");
  }

  if (options.authToken.trim().length === 0) {
    throw new Error("Twilio authToken must not be empty.");
  }

  if (options.from.trim().length === 0) {
    throw new Error("Twilio from number must not be empty.");
  }
}
