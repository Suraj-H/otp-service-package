---
"@otp-service/core": minor
"@otp-service/redis-store": minor
"@otp-service/starter": minor
"@otp-service/testkit": minor
---

**Security fix:** parallel verify requests can no longer pass `maxVerifyAttempts`, use one OTP more than once, or bring a used challenge back.

**Breaking for custom stores:** `ChallengeStore` now has `create`, `takeAttempt` and `delete`. Replace `get` and `update` with an atomic `takeAttempt`, and return from `delete` whether the call removed the record. See the `@otp-service/core` README.

**Breaking for custom Redis clients:** `RedisStoreClient` needs `eval` and no longer needs `get`. A `node-redis` client works without changes. Redis 6.0 or later is required.

A challenge with no attempts left now returns `ATTEMPTS_EXCEEDED` until it expires. Before, the second call after the limit returned `EXPIRED`. Challenges from 0.1 stay valid after the upgrade. Update all instances: the fix is complete only when no 0.1 instance runs.
