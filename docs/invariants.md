# Invariants of the challenge lifecycle

These rules must always be true. If you change `verifyChallenge` or a `ChallengeStore`, check this page first.

## Why verify pays first

`verifyChallenge` uses one attempt, and only then compares the OTP. A correct OTP counts only for the call that removes the record. Both steps are atomic in the store, so parallel calls cannot share an attempt or a success.

Version 0.1 read the record, compared, and then wrote the result. Two parallel calls were enough to break rules 1, 2 and 3.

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

- **Proved**: [verify-challenge.smt2](proofs/verify-challenge.smt2) is an induction proof for any number of callers and any limit. Z3 checks it. It is a proof about a model of the algorithm, not about the TypeScript code.
- **Checked**: [verify-challenge.test.ts](../tests/invariants/verify-challenge.test.ts) runs the real code in every order of up to 4 parallel calls, for limits 1 to 3. This is complete inside those bounds only.
- **Tested**: property tests with random input. They can find a counterexample, but they do not prove the rule. [core-redis.test.ts](../tests/integration/core-redis.test.ts) needs a real Redis.

## The rules depend on these assumptions

- `takeAttempt` and `delete` are atomic. Redis runs one command or one script at a time.
- `challengeId` is unique. The default is `randomUUID()`.
- Redis does not lose a confirmed write. A failover can lose one, because Redis replication is asynchronous. Then a used attempt or a used challenge can come back.
- All instances use this version. During a rolling deploy, a 0.1 instance can still break rules 1 to 3.

## Not guaranteed

- **A limit for each recipient.** The attempt limit is for one challenge. Each new challenge has new attempts, so your app must limit how often a recipient can request a code.
- **Strict order for parallel calls.** Example with limit 1: a correct guess takes the last attempt, a parallel wrong guess gets `ATTEMPTS_EXCEEDED`, and then the correct guess gets `VERIFIED`.
- **A free retry after a crash.** If the process stops after it uses an attempt, that attempt stays used.
