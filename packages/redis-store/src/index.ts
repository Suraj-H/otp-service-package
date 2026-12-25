import type { ChallengeRecord, ChallengeStore, OtpChannel } from "@otp-service/core";

/** The commands this store needs. A node-redis client fits as is. Wrap other clients. */
export interface RedisStoreClient {
  del(key: string): Promise<number>;
  eval(script: string, options: { arguments: string[]; keys: string[] }): Promise<unknown>;
  set(key: string, value: string, options: { expiration: { type: "EX"; value: number } }): Promise<unknown>;
}

export interface CreateRedisChallengeStoreOptions {
  client: RedisStoreClient;
  clock?: () => Date;
  keyPrefix?: string;
}

interface SerializedChallengeRecord {
  attemptsRemaining: number;
  channel: OtpChannel;
  challengeId: string;
  createdAt: string;
  expiresAt: string;
  otpHash: string;
  purpose: string;
  recipient: string;
}

/**
 * Takes one attempt and returns the value from before the change. Redis runs a script as one atomic step.
 *
 * Only the leading counter is rewritten. Decoding the JSON here would be unsafe: cjson rejects some
 * strings that JSON.parse accepts, so a crafted recipient could avoid the counter.
 * An unexpected value is an error, never a free attempt. KEEPTTL needs Redis 6.0 or later.
 */
const TAKE_ATTEMPT_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value then return false end
local attempts, rest = string.match(value, '^{"attemptsRemaining":(%d+)(,.*)$')
if not attempts then return redis.error_reply('ERR OTP challenge record has an unexpected format') end
if tonumber(attempts) > 0 then
  local nextValue = '{"attemptsRemaining":' .. string.format('%d', tonumber(attempts) - 1) .. rest
  redis.call('SET', KEYS[1], nextValue, 'KEEPTTL')
end
return value
`;

export function createRedisChallengeStore(
  options: CreateRedisChallengeStoreOptions
): ChallengeStore {
  const clock = options.clock ?? (() => new Date());
  const keyPrefix = options.keyPrefix ?? "otp:challenge";

  return {
    async create(record) {
      await options.client.set(toRedisKey(keyPrefix, record.challengeId), serializeRecord(record), {
        expiration: {
          type: "EX",
          value: ttlSecondsFrom(record.expiresAt, clock)
        }
      });
    },

    async delete(challengeId) {
      return (await options.client.del(toRedisKey(keyPrefix, challengeId))) === 1;
    },

    async takeAttempt(challengeId) {
      const value = await options.client.eval(TAKE_ATTEMPT_SCRIPT, {
        arguments: [],
        keys: [toRedisKey(keyPrefix, challengeId)]
      });
      if (value === null) {
        return null;
      }

      if (typeof value !== "string") {
        throw new Error("Redis client must return the challenge record as a string.");
      }

      return deserializeRecord(value);
    }
  };
}

function deserializeRecord(value: string): ChallengeRecord {
  let parsed: unknown;

  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Redis challenge record contains invalid JSON.");
  }

  assertSerializedChallengeRecord(parsed);

  return {
    attemptsRemaining: parsed.attemptsRemaining,
    channel: parsed.channel,
    challengeId: parsed.challengeId,
    createdAt: new Date(parsed.createdAt),
    expiresAt: new Date(parsed.expiresAt),
    otpHash: parsed.otpHash,
    purpose: parsed.purpose,
    recipient: parsed.recipient
  };
}

function assertSerializedChallengeRecord(value: unknown): asserts value is SerializedChallengeRecord {
  if (typeof value !== "object" || value === null) {
    throw new Error("Redis challenge record must be an object.");
  }

  const record = value as Record<string, unknown>;

  if (!Number.isInteger(record.attemptsRemaining)) {
    throw new Error("Redis challenge record attemptsRemaining must be an integer.");
  }

  if (record.channel !== "sms" && record.channel !== "email") {
    throw new Error("Redis challenge record channel is invalid.");
  }

  const stringFields = ["challengeId", "createdAt", "expiresAt", "otpHash", "purpose", "recipient"] as const;

  for (const field of stringFields) {
    const fieldValue = record[field];
    if (typeof fieldValue !== "string" || fieldValue.trim().length === 0) {
      throw new Error(`Redis challenge record ${field} must be a non-empty string.`);
    }
  }

  if (Number.isNaN(new Date(record.createdAt as string).getTime())) {
    throw new Error("Redis challenge record createdAt must be a valid ISO date string.");
  }

  if (Number.isNaN(new Date(record.expiresAt as string).getTime())) {
    throw new Error("Redis challenge record expiresAt must be a valid ISO date string.");
  }
}

// attemptsRemaining must stay the first field: TAKE_ATTEMPT_SCRIPT matches it at the start of the value.
function serializeRecord(record: ChallengeRecord): string {
  return JSON.stringify({
    attemptsRemaining: record.attemptsRemaining,
    channel: record.channel,
    challengeId: record.challengeId,
    createdAt: record.createdAt.toISOString(),
    expiresAt: record.expiresAt.toISOString(),
    otpHash: record.otpHash,
    purpose: record.purpose,
    recipient: record.recipient
  } satisfies SerializedChallengeRecord);
}

function toRedisKey(keyPrefix: string, challengeId: string): string {
  return `${keyPrefix}:${challengeId}`;
}

function ttlSecondsFrom(expiresAt: Date, clock: () => Date): number {
  const millisecondsRemaining = expiresAt.getTime() - clock().getTime();
  return Math.max(0, Math.ceil(millisecondsRemaining / 1000));
}
