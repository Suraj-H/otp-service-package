import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import process from "node:process";

export type OtpChannel = "email" | "sms";

export interface ChallengeRecord {
  attemptsRemaining: number;
  channel: OtpChannel;
  challengeId: string;
  createdAt: Date;
  expiresAt: Date;
  otpHash: string;
  purpose: string;
  recipient: string;
}

/** At most `maxSends` codes for one recipient in any period of `windowSeconds`. */
export interface SendLimit {
  maxSends: number;
  windowSeconds: number;
}

export const DEFAULT_SEND_LIMIT: SendLimit = { maxSends: 3, windowSeconds: 600 };

/**
 * Challenge persistence. `delete`, `takeAttempt` and `takeSend` must each be one atomic step in the
 * backing store. The limits and single use of an OTP depend on it (see docs/invariants.md).
 * A separate read followed by a write is not atomic.
 */
export interface ChallengeStore {
  create(record: ChallengeRecord): Promise<void>;
  /** Resolves to true only for the one call that removed the record. */
  delete(challengeId: string): Promise<boolean>;
  /**
   * Uses one attempt and resolves to the record as it was before the call, or null if there is none.
   * `verifyChallenge` returns `channel`, `purpose` and `recipient` from this record to the app.
   * `attemptsRemaining: 0` in the result means that no attempt was left to use.
   * Must not create a missing record, go below zero, or change the expiry.
   */
  takeAttempt(challengeId: string): Promise<ChallengeRecord | null>;
  /**
   * Resolves to 0 and counts one send for `key`, if fewer than `maxSends` were counted in the last
   * `windowMilliseconds`. Otherwise counts nothing, and resolves to the milliseconds until the next
   * send is possible. `key` is a short ASCII string.
   */
  takeSend(key: string, maxSends: number, windowMilliseconds: number): Promise<number>;
}

export interface DeliveryRequest {
  challengeId: string;
  channel: OtpChannel;
  expiresAt: Date;
  otp: string;
  purpose: string;
  recipient: string;
}

/**
 * Sends the OTP. If it is certain that no message was sent, throw an `OtpDeliveryError` with
 * `DEFINITIVE_FAILURE`. Every other error means that the user can still get the code.
 */
export interface OtpDelivery {
  sendChallenge(request: DeliveryRequest): Promise<void>;
}

/** `DEFINITIVE_FAILURE`: certainly not sent. `OUTCOME_UNKNOWN`: the user can still get the message. */
export type OtpDeliveryOutcome = "DEFINITIVE_FAILURE" | "OUTCOME_UNKNOWN";

export class OtpDeliveryError extends Error {
  readonly code: string;
  override readonly cause?: unknown;
  readonly deliveryOutcome: OtpDeliveryOutcome;
  readonly provider: string;
  /** The same request can succeed later. After `OUTCOME_UNKNOWN`, the user can then get two messages. */
  readonly retryable: boolean;

  constructor(input: {
    cause?: unknown;
    code: string;
    deliveryOutcome: OtpDeliveryOutcome;
    message: string;
    provider: string;
    retryable: boolean;
  }) {
    super(input.message);
    this.name = "OtpDeliveryError";
    this.code = input.code;
    this.deliveryOutcome = input.deliveryOutcome;
    this.provider = input.provider;
    this.retryable = input.retryable;
    this.cause = input.cause;
  }
}

/** Errors from before there is a connection, so the provider got no request. */
const NOT_CONNECTED_CODES = new Set<unknown>(["EAI_AGAIN", "ECONNREFUSED", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"]);

/**
 * For delivery adapters: what one failed HTTP request to a provider means for the message.
 * Pass the status of the answer, or the error if there was no answer.
 *
 * Only a refusal is a definitive failure: a 4xx status, or no connection. A 5xx, 408 or 409 can also
 * come after the provider accepted the message. See docs/guides/delivery-failures.md.
 */
export function deliveryOutcomeOf(failure: { error: unknown } | { status: number }): OtpDeliveryOutcome {
  const refused =
    "status" in failure
      ? failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 409
      : // `fetch` puts the network error in `cause`. Other clients throw it as is.
        [failure.error, readProperty(failure.error, "cause")].some((error) =>
          NOT_CONNECTED_CODES.has(readProperty(error, "code"))
        );
  return refused ? "DEFINITIVE_FAILURE" : "OUTCOME_UNKNOWN";
}

export interface OtpSigner {
  hash(otp: string): string;
  verify(otp: string, otpHash: string): boolean;
}

export interface OtpPolicy {
  maxVerifyAttempts: number;
  otpLength: number;
  /** Default: `DEFAULT_SEND_LIMIT`. Use `false` only if your app limits the sends itself. */
  sendLimit?: SendLimit | false;
  ttlSeconds: number;
}

export interface CreateOtpServiceOptions {
  challengeIdGenerator?: () => string;
  clock?: () => Date;
  delivery: OtpDelivery;
  /**
   * Called when a send failed but the user can still get the code. The caller of `generateChallenge`
   * gets a normal result then, so log the error here. Default: a Node.js process warning.
   * Do not log `error.cause` without a check: it can contain the answer of the provider.
   */
  onDeliveryUnknown?: (error: unknown, challengeId: string) => void | Promise<void>;
  otpGenerator?: (length: number) => string;
  policy: OtpPolicy;
  signer: OtpSigner;
  store: ChallengeStore;
}

export interface GenerateChallengeInput {
  channel: OtpChannel;
  purpose: string;
  recipient: string;
}

export type GenerateChallengeResult =
  | { challengeId: string; expiresAt: Date; status: "CHALLENGE_CREATED" }
  | { retryAfterSeconds: number; status: "SEND_LIMIT_EXCEEDED" };

export interface VerifyChallengeInput {
  challengeId: string;
  otp: string;
}

/**
 * Who was verified, and for what. The values come from the store, exactly as `generateChallenge` got them.
 * Use these values, not values from the verify request: the client controls that request.
 */
export interface VerifiedChallenge {
  challengeId: string;
  channel: OtpChannel;
  purpose: string;
  recipient: string;
  status: "VERIFIED";
}

export type VerifyChallengeResult =
  | VerifiedChallenge
  | { attemptsRemaining: number; challengeId: string; status: "INVALID" }
  | { challengeId: string; status: "EXPIRED" }
  | { challengeId: string; status: "ATTEMPTS_EXCEEDED" };

export interface OtpService {
  /**
   * `CHALLENGE_CREATED` means that the user can have the code, not that it arrived. If the message was
   * certainly not sent, this throws the error of the delivery adapter and stores nothing.
   */
  generateChallenge(input: GenerateChallengeInput): Promise<GenerateChallengeResult>;
  verifyChallenge(input: VerifyChallengeInput): Promise<VerifyChallengeResult>;
}

export function createOtpService(options: CreateOtpServiceOptions): OtpService {
  const clock = options.clock ?? (() => new Date());
  const challengeIdGenerator = options.challengeIdGenerator ?? randomUUID;
  const otpGenerator = options.otpGenerator ?? defaultOtpGenerator;
  const policy = validatePolicy(options.policy);
  const sendLimit = policy.sendLimit ?? DEFAULT_SEND_LIMIT;

  return {
    async generateChallenge(input) {
      validateGenerateChallengeInput(input);

      if (sendLimit !== false) {
        // Count the send before it happens, so parallel calls cannot share one place.
        const wait = await options.store.takeSend(toSendKey(input.recipient), sendLimit.maxSends, sendLimit.windowSeconds * 1000);
        if (wait !== 0) {
          return { retryAfterSeconds: Math.ceil(wait / 1000), status: "SEND_LIMIT_EXCEEDED" };
        }
      }

      const createdAt = clock();
      const expiresAt = new Date(createdAt.getTime() + policy.ttlSeconds * 1000);
      const challengeId = challengeIdGenerator();
      const otp = otpGenerator(policy.otpLength);
      const record: ChallengeRecord = {
        attemptsRemaining: policy.maxVerifyAttempts,
        challengeId,
        channel: input.channel,
        createdAt,
        expiresAt,
        otpHash: options.signer.hash(otp),
        purpose: input.purpose,
        recipient: input.recipient
      };

      await options.store.create(record);

      try {
        await options.delivery.sendChallenge({
          challengeId,
          channel: input.channel,
          expiresAt,
          otp,
          purpose: input.purpose,
          recipient: input.recipient
        });
      } catch (error) {
        // Not `instanceof`: an app can have two copies of core.
        if (readProperty(error, "deliveryOutcome") === "DEFINITIVE_FAILURE") {
          await options.store.delete(challengeId);
          throw error;
        }

        // The code can still arrive. A throw would hide the only ID that can verify it.
        reportUnknownDelivery(options.onDeliveryUnknown, error, challengeId);
      }

      return {
        challengeId,
        expiresAt,
        status: "CHALLENGE_CREATED"
      };
    },

    async verifyChallenge(input) {
      validateVerifyChallengeInput(input);

      // Pay for the attempt before the comparison, so parallel calls cannot share one attempt.
      const record = await options.store.takeAttempt(input.challengeId);
      if (record === null) {
        return {
          challengeId: input.challengeId,
          status: "EXPIRED"
        };
      }

      // A custom store can lose a field. Stop here, so the app never gets a VERIFIED without a recipient.
      validateGenerateChallengeInput(record);

      if (record.expiresAt.getTime() <= clock().getTime()) {
        await options.store.delete(record.challengeId);
        return {
          challengeId: record.challengeId,
          status: "EXPIRED"
        };
      }

      // Keep the used-up record until it expires. A parallel call that took the last attempt
      // with the correct OTP can still need it.
      if (record.attemptsRemaining <= 0) {
        return {
          challengeId: record.challengeId,
          status: "ATTEMPTS_EXCEEDED"
        };
      }

      if (options.signer.verify(input.otp, record.otpHash)) {
        // Only the call that removes the record wins. For the others, the OTP is already used.
        const isFirstUse = await options.store.delete(record.challengeId);
        if (!isFirstUse) {
          return {
            challengeId: record.challengeId,
            status: "EXPIRED"
          };
        }

        return {
          challengeId: record.challengeId,
          channel: record.channel,
          purpose: record.purpose,
          recipient: record.recipient,
          status: "VERIFIED"
        };
      }

      const attemptsRemaining = record.attemptsRemaining - 1;
      if (attemptsRemaining === 0) {
        return {
          challengeId: record.challengeId,
          status: "ATTEMPTS_EXCEEDED"
        };
      }

      return {
        attemptsRemaining,
        challengeId: record.challengeId,
        status: "INVALID"
      };
    }
  };
}

export function hmacOtpSigner(input: { secret: string }): OtpSigner {
  if (input.secret.trim().length === 0) {
    throw new Error("OTP signer secret must not be empty.");
  }

  return {
    hash(otp) {
      return createHmac("sha256", input.secret).update(otp).digest("hex");
    },
    verify(otp, otpHash) {
      const hashedOtp = createHmac("sha256", input.secret).update(otp).digest("hex");
      const expected = Buffer.from(otpHash, "hex");
      const actual = Buffer.from(hashedOtp, "hex");

      if (expected.length !== actual.length) {
        return false;
      }

      return timingSafeEqual(actual, expected);
    }
  };
}

/** Never throws and does not wait, so a broken log hook cannot stop the answer to the user. */
function reportUnknownDelivery(
  hook: CreateOtpServiceOptions["onDeliveryUnknown"],
  error: unknown,
  challengeId: string
): void {
  // Only fixed fields: the message of a custom error can contain the OTP or the recipient.
  const warn = () => {
    const source = [readProperty(error, "provider"), readProperty(error, "code")].filter(Boolean).join(" ");
    process.emitWarning(
      `OTP delivery failed (${source || "unknown error"}), but the user can still get the code. Set onDeliveryUnknown to log the error.`,
      "OtpDeliveryWarning"
    );
  };

  if (hook === undefined) {
    warn();
    return;
  }

  Promise.resolve()
    .then(() => hook(error, challengeId))
    .catch(warn);
}

function readProperty(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

function defaultOtpGenerator(length: number): string {
  let otp = "";

  for (let index = 0; index < length; index += 1) {
    otp += randomInt(0, 10).toString();
  }

  return otp;
}

/**
 * The key that sends are counted under. Case and outer spaces do not make a new recipient.
 * `purpose` and `channel` are not in the key: they often come from the client, and each new value
 * would give new sends. The hash keeps the key short for any input. It does not hide the recipient.
 */
function toSendKey(recipient: string): string {
  return createHash("sha256").update(recipient.trim().toLowerCase()).digest("hex");
}

function validateGenerateChallengeInput(input: GenerateChallengeInput): void {
  if (input.channel !== "sms" && input.channel !== "email") {
    throw new Error("Challenge channel must be either sms or email.");
  }

  requireNonEmptyString(input.recipient, "Challenge recipient must not be empty.");
  requireNonEmptyString(input.purpose, "Challenge purpose must not be empty.");
}

function validatePolicy(policy: OtpPolicy): OtpPolicy {
  if (!Number.isInteger(policy.maxVerifyAttempts) || policy.maxVerifyAttempts <= 0) {
    throw new Error("OTP policy maxVerifyAttempts must be a positive integer.");
  }

  if (!Number.isInteger(policy.otpLength) || policy.otpLength < 4) {
    throw new Error("OTP policy otpLength must be an integer greater than or equal to 4.");
  }

  if (!Number.isInteger(policy.ttlSeconds) || policy.ttlSeconds <= 0) {
    throw new Error("OTP policy ttlSeconds must be a positive integer.");
  }

  if (policy.sendLimit) {
    const { maxSends, windowSeconds } = policy.sendLimit;
    if (!Number.isInteger(maxSends) || maxSends <= 0 || !Number.isInteger(windowSeconds) || windowSeconds <= 0) {
      throw new Error("OTP policy sendLimit maxSends and windowSeconds must be positive integers.");
    }
  }

  return policy;
}

function validateVerifyChallengeInput(input: VerifyChallengeInput): void {
  requireNonEmptyString(input.challengeId, "Challenge ID must not be empty.");
  requireNonEmptyString(input.otp, "OTP input must not be empty.");
}

function requireNonEmptyString(value: unknown, message: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(message);
  }

  return value.trim();
}
