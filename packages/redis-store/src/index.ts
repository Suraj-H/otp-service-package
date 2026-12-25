import type { ChallengeRecord, ChallengeStore, OtpChannel } from "@otp-service/core";

/**
 * The commands this store needs. A node-redis client fits as is. Wrap other clients.
 *
 * There is no `set` here on purpose. Each client passes the expiry in its own way, and node-redis v4
 * ignores the option names of v5 without an error, so keys never expired.
 */
export interface RedisStoreClient {
  del(key: string): Promise<number>;
  eval(script: string, options: { arguments: string[]; keys: string[] }): Promise<unknown>;
}

export interface CreateRedisChallengeStoreOptions {
  client: RedisStoreClient;
  clock?: () => Date;
  /** Use one prefix for all OTP purposes of an app: the send limit is counted for each prefix. */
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

const CREATE_SCRIPT = "return redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])";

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

/**
 * Counts one send and returns 0, or returns the milliseconds until the next send is possible.
 *
 * The list has the times of the newest sends, newest first. If the oldest place is still inside the
 * window, the limit is reached. A counter with an expiry is not enough: it allows almost two times the
 * limit around the moment when it expires. The time comes from Redis, so all app servers use one clock.
 */
const TAKE_SEND_SCRIPT = `
local maxSends, window = tonumber(ARGV[1]), tonumber(ARGV[2])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local oldest = redis.call('LINDEX', KEYS[1], maxSends - 1)
if oldest and tonumber(oldest) + window > now then return tonumber(oldest) + window - now end
redis.call('LPUSH', KEYS[1], string.format('%.0f', now))
redis.call('LTRIM', KEYS[1], 0, maxSends - 1)
redis.call('PEXPIRE', KEYS[1], window)
return 0
`;

export function createRedisChallengeStore(
  options: CreateRedisChallengeStoreOptions
): ChallengeStore {
  const clock = options.clock ?? (() => new Date());
  const keyPrefix = options.keyPrefix ?? "otp:challenge";

  return {
    async create(record) {
      const ttlMilliseconds = record.expiresAt.getTime() - clock().getTime();
      await options.client.eval(CREATE_SCRIPT, {
        arguments: [serializeRecord(record), String(ttlMilliseconds)],
        keys: [toRedisKey(keyPrefix, record.challengeId)]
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
    },

    async takeSend(key, maxSends, windowMilliseconds) {
      const wait = await options.client.eval(TAKE_SEND_SCRIPT, {
        arguments: [String(maxSends), String(windowMilliseconds)],
        // Challenge keys start with `${keyPrefix}:`, so no challengeId can point to this key.
        keys: [`${keyPrefix}-sends:${key}`]
      });
      if (typeof wait !== "number") {
        throw new Error("Redis client must return the send limit result as a number.");
      }

      return wait;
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
