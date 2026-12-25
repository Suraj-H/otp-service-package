# Invariants of the challenge lifecycle

These rules must always be true. If you change `generateChallenge`, `verifyChallenge` or a `ChallengeStore`, check this page first.

## Why verify pays first

`verifyChallenge` uses one attempt, and only then compares the OTP. A correct OTP counts only for the call that removes the record. Both steps are atomic in the store, so parallel calls cannot share an attempt or a success.

Version 0.1 read the record, compared, and then wrote the result. Two parallel calls were enough to break rules 1, 2 and 3.

## Why the send limit remembers times

`generateChallenge` counts a send before it happens, in one atomic step. The store keeps the times of the newest sends. A counter with an expiry is simpler, but it allows almost two times the limit around the moment when it expires.

## Rules

| # | Rule | Evidence |
|---|------|----------|
| 1 | There are never more OTP comparisons than `maxVerifyAttempts` for one challenge. | **Proved**, checked, tested with Redis |
| 2 | A challenge gives `VERIFIED` at most one time. | **Proved**, checked, tested with Redis |
| 3 | A removed challenge never comes back. | **Proved**, checked, tested with Redis |
| 4 | A correct OTP that got an attempt gives `VERIFIED` (one time), unless the challenge expires. | Checked |
| 5 | Without parallel calls, results are equal to a simple reference model. | Tested |
| 6 | Every Redis key has an expiry, and an attempt does not change it. | Tested with Redis |
| 7 | The store returns `purpose` and `recipient` unchanged for any string. | Tested with Redis |
| 8 | A Redis record that cannot be counted is an error, not a free attempt. | Tested with Redis |
| 9 | One recipient gets at most `maxSends` codes in any period of `windowSeconds`. | **Proved**, tested with Redis |
| 10 | `purpose`, `channel`, letter case and outer spaces do not give new sends. | Tested |
| 11 | The Twilio and Resend providers accept only one spelling of an address, apart from letter case. | Tested |
| 12 | The default SMS and email texts are the same for every `purpose` and `recipient`. | Tested |
| 13 | A recipient or channel that the provider refuses gives `422` in every framework, and nothing is sent. It counts as a send, so after the limit it gives `429`. | Tested |
| 14 | `VERIFIED` has the `channel`, `purpose` and `recipient` that `generateChallenge` got for this challenge. The verify request cannot change them. | Tested with Redis over HTTP |
| 15 | If a code was sent, `generateChallenge` returns its `challengeId` and the code can be verified, for every answer or failure of the provider. | Tested with real HTTP and Redis |
| 16 | If a message was certainly not sent, `generateChallenge` throws and no challenge stays in the store. | Tested with real HTTP and Redis |
| 17 | One `generateChallenge` call makes at most one request to the provider. | Tested |

- **Proved**: [verify-challenge.smt2](proofs/verify-challenge.smt2) and [send-limit.smt2](proofs/send-limit.smt2) are induction proofs for any number of callers and any limit. Z3 checks them. They are proofs about a model of the algorithm, not about the TypeScript code.
- **Checked**: [verify-challenge.test.ts](../tests/invariants/verify-challenge.test.ts) runs the real code in every order of up to 4 parallel calls, for limits 1 to 3. This is complete inside those bounds only.
- **Tested**: property tests with random input. They can find a counterexample, but they do not prove the rule. See [send-limit.test.ts](../tests/invariants/send-limit.test.ts), [delivery-outcome.test.ts](../tests/invariants/delivery-outcome.test.ts), [delivery-failures.test.ts](../tests/integration/delivery-failures.test.ts), [message-text.test.ts](../tests/invariants/message-text.test.ts), [verified-identity.test.ts](../tests/integration/verified-identity.test.ts) and [http-contract.test.ts](../tests/integration/http-contract.test.ts). [core-redis.test.ts](../tests/integration/core-redis.test.ts) needs a real Redis.

## The rules depend on these assumptions

- `takeAttempt`, `delete` and `takeSend` are atomic. Redis runs one command or one script at a time.
- `challengeId` is unique. The default is `randomUUID()`.
- Redis does not lose a confirmed write. A failover can lose one, because Redis replication is asynchronous. Then a used attempt, a used challenge or a counted send can come back.
- The Redis clock does not go back. If it does, a recipient can wait longer.
- All OTP purposes use one store and one key prefix. The send limit is counted for each key prefix.
- A custom message formatter does not use text from the client.
- A custom store returns every field of the record unchanged. If `channel`, `purpose` or `recipient` is missing, `verifyChallenge` throws.
- For rule 15: the provider sends nothing when it answers 4xx, except 408 and 409, or when there is no connection. The HTTP client makes one request and does not retry. The app server does not stop during the send. See [delivery-failures.md](guides/delivery-failures.md) for the sources.
- A custom `OtpDelivery` uses `DEFINITIVE_FAILURE` only if nothing was sent.
- A custom `OtpDelivery` sends only to one spelling of each address.
- All instances use this version. During a rolling deploy, a 0.1 instance can still break rules 1 to 3, and it does not count sends.

## Not guaranteed

- **The correct purpose.** The library says which purpose was verified. Only your app knows which purpose is correct for the action, so it must check.
- **A limit for each client.** The send limit is for one recipient. One client can still request codes for many recipients. Limit that in your app, for example per IP address.
- **One limit for one person.** `user+1@example.com` and `user+2@example.com` can be the same mailbox, but the library counts them separately.
- **Protection of the recipient's quota.** Anyone who can call your generate route can use the 3 sends of a recipient. Then the real user must wait. Every limit per recipient has this cost.
- **A refund.** A send that fails also counts, also when the provider refused it. Otherwise a client could flood your provider account with requests that fail.
- **Arrival.** `CHALLENGE_CREATED` does not mean that the message arrived.
- **Strict order for parallel calls.** Example with limit 1: a correct guess takes the last attempt, a parallel wrong guess gets `ATTEMPTS_EXCEEDED`, and then the correct guess gets `VERIFIED`.
- **A free retry after a crash.** If the process stops after it uses an attempt, that attempt stays used.
