import type {
  ChallengeRecord,
  ChallengeStore,
  DeliveryRequest,
  OtpDelivery
} from "@otp-service/core";

export class InMemoryChallengeStore implements ChallengeStore {
  private readonly records = new Map<string, ChallengeRecord>();
  private readonly sends = new Map<string, number[]>();

  /** `clock` is used only for the send limit. */
  constructor(private readonly clock: () => Date = () => new Date()) {}

  create(record: ChallengeRecord): Promise<void> {
    this.records.set(record.challengeId, structuredClone(record));
    return Promise.resolve();
  }

  delete(challengeId: string): Promise<boolean> {
    return Promise.resolve(this.records.delete(challengeId));
  }

  /** Reads a record for test assertions. Not part of `ChallengeStore`. */
  get(challengeId: string): Promise<ChallengeRecord | null> {
    const record = this.records.get(challengeId);
    return Promise.resolve(record ? structuredClone(record) : null);
  }

  list(): ChallengeRecord[] {
    return Array.from(this.records.values(), (record) => structuredClone(record));
  }

  mustGet(challengeId: string): ChallengeRecord {
    const record = this.records.get(challengeId);
    if (record === undefined) {
      throw new Error(`Missing challenge ${challengeId}`);
    }

    return structuredClone(record);
  }

  reset(): void {
    this.records.clear();
    this.sends.clear();
  }

  // Atomic: there is no await between the read and the write.
  takeAttempt(challengeId: string): Promise<ChallengeRecord | null> {
    const record = this.records.get(challengeId);
    if (record === undefined) {
      return Promise.resolve(null);
    }

    const before = structuredClone(record);
    record.attemptsRemaining = Math.max(0, record.attemptsRemaining - 1);
    return Promise.resolve(before);
  }

  // Atomic for the same reason. The list has the times of the newest sends, newest first.
  takeSend(key: string, maxSends: number, windowMilliseconds: number): Promise<number> {
    const now = this.clock().getTime();
    const times = this.sends.get(key) ?? [];
    const oldest = times[maxSends - 1];
    if (oldest !== undefined && oldest + windowMilliseconds > now) {
      return Promise.resolve(oldest + windowMilliseconds - now);
    }

    this.sends.set(key, [now, ...times].slice(0, maxSends));
    return Promise.resolve(0);
  }
}

export class RecordingDelivery implements OtpDelivery {
  readonly requests: DeliveryRequest[] = [];

  sendChallenge(request: DeliveryRequest): Promise<void> {
    this.requests.push(structuredClone(request));
    return Promise.resolve();
  }

  lastRequest(): DeliveryRequest {
    const request = this.requests.at(-1);
    if (request === undefined) {
      throw new Error("No delivery requests were recorded.");
    }

    return structuredClone(request);
  }

  reset(): void {
    this.requests.length = 0;
  }
}

export interface DeterministicOtpGenerator {
  nextOtp(): string;
  remaining(): string[];
  reset(): void;
}

export function createDeterministicOtpGenerator(
  values: readonly string[]
): DeterministicOtpGenerator {
  if (values.length === 0) {
    throw new Error("Deterministic OTP generator requires at least one OTP value.");
  }

  let index = 0;

  return {
    nextOtp() {
      const value = values[index];
      if (value === undefined) {
        throw new Error("Deterministic OTP generator ran out of values.");
      }

      index += 1;
      return value;
    },
    remaining() {
      return [...values.slice(index)];
    },
    reset() {
      index = 0;
    }
  };
}

export function createFixedClock(isoDate: string): () => Date {
  const fixed = new Date(isoDate);
  if (Number.isNaN(fixed.getTime())) {
    throw new Error("Fixed clock requires a valid ISO date.");
  }

  return () => new Date(fixed.getTime());
}
