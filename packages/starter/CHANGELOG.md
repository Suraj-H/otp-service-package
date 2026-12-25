# @otp-service/starter

## 0.3.0

### Minor Changes

- a5aa76d: **Fix:** a code that arrives now works, also when the provider sent it and then failed.
  
  After a timeout, a broken connection, a 5xx or a broken answer, the user can still get the code. Before, `generateChallenge` threw without the `challengeId`, and after a 5xx it also removed the challenge, so the code could not work. Now it returns `CHALLENGE_CREATED`, and the HTTP routes answer `201`.
  
  **New:** pass `onDeliveryUnknown` to log these failures. Without it, Node.js prints a warning. `deliveryOutcomeOf` helps you write your own delivery adapter.
  
  **Breaking:**
  
  - `generateChallenge` no longer throws for `OUTCOME_UNKNOWN`, or for an error of a custom adapter that is not an `OtpDeliveryError`. It throws only for `DEFINITIVE_FAILURE`. If you log or count these errors in a `catch`, move that code to `onDeliveryUnknown`.
  - A 5xx, 408, 409 or 3xx answer is now `OUTCOME_UNKNOWN`. A refused connection, a DNS error and a connect timeout are now `DEFINITIVE_FAILURE`, and the challenge is removed.
  
  Set a timeout in your HTTP client, and do not retry in it. See the guide "When a send fails".
- df8ef57: **A `VERIFIED` result now says who was verified, and for what.** It has `recipient`, `purpose` and `channel`, exactly as `generateChallenge` got them. Use these values to log a user in. Do not use a recipient or purpose from the verify request, because the client controls it.
  
  **Breaking:**
  
  - Express, Fastify and Nest: the verify route needs `onVerified`. It runs on the server after a correct code and before the `200` response. Log the user in there. The HTTP response did not change: the client still gets only `challengeId` and `status`.
  - Your own routes: do not send the full `verifyChallenge` result to the client. It now contains the recipient.
  - Nest: `createOtpController(pathPrefix)` is now `createOtpController({ onVerified, pathPrefix })`. If you call `controller.verifyChallenge` directly, pass the request as the third argument.
  - Custom stores: `verifyChallenge` throws if `takeAttempt` returns a record without its `channel`, `purpose` or `recipient`.
  
  Redis needs no migration. Codes that 0.2 sent stay valid after the upgrade.

### Patch Changes

- Updated dependencies [a5aa76d]
- Updated dependencies [df8ef57]
  - @otp-service/core@0.3.0
  - @otp-service/provider-email-resend@0.3.0
  - @otp-service/provider-sms-twilio@0.3.0
  - @otp-service/redis-store@0.2.2

## 0.2.1

### Patch Changes

- f91f2a8: README corrections only, no code change. The examples compile, the links in the core README work, broken JSON is documented as `400`, the starter README names the Redis 6.0 requirement, and the Twilio README no longer recommends API keys, which the adapter does not support.
- 897c4d6: Documentation: use one `keyPrefix` for all OTP purposes of an app, because the send limit is counted for each prefix.
- Updated dependencies [f91f2a8]
- Updated dependencies [897c4d6]
- Updated dependencies [897c4d6]
  - @otp-service/core@0.2.1
  - @otp-service/provider-sms-twilio@0.2.1
  - @otp-service/redis-store@0.2.1
  - @otp-service/provider-email-resend@0.2.1

## 0.2.0

### Minor Changes

- be39c10: **Security fix:** parallel verify requests can no longer pass `maxVerifyAttempts`, use one OTP more than once, or bring a used challenge back.

  **Breaking for custom stores:** `ChallengeStore` now has `create`, `takeAttempt` and `delete`. Replace `get` and `update` with an atomic `takeAttempt`, and return from `delete` whether the call removed the record. See the `@otp-service/core` README.

  **Breaking for custom Redis clients:** `RedisStoreClient` needs `eval` and no longer needs `get`. A `node-redis` client works without changes. Redis 6.0 or later is required.

  A challenge with no attempts left now returns `ATTEMPTS_EXCEEDED` until it expires. Before, the second call after the limit returned `EXPIRED`. Challenges from 0.1 stay valid after the upgrade. Update all instances: the fix is complete only when no 0.1 instance runs.

- 3c613cd: **Fix:** challenge keys now always expire in Redis. With `redis` v4, the store passed an option that this client ignores without an error, so keys with a phone number or an email address stayed in Redis forever.

  `RedisStoreClient` now needs only `del` and `eval`. `node-redis` v4, v5 and v6 work without a wrapper.

  Old keys without an expiry stay until you delete them. To find them, scan your key prefix (default `otp:challenge:*`) for keys with a `TTL` of `-1`.

- c1191dc: **New, on by default:** one recipient gets at most 3 codes in any 10 minutes, for all purposes together. After that, `generateChallenge` returns `SEND_LIMIT_EXCEEDED` with `retryAfterSeconds`, and the HTTP routes answer `429` with a `Retry-After` header. Before, an attacker could request any number of codes, and each code gave new guesses. Change the limit with `policy.sendLimit`, or set it to `false`.

  **Breaking:**

  - `generateChallenge` has a second possible result. Check `status` before you use `challengeId`.
  - Custom stores need `takeSend`. See the `@otp-service/core` README.
  - Twilio recipients must be E.164 numbers (`+15551234567`). Resend recipients must be one plain ASCII address. Other formats give `INVALID_RECIPIENT`. With many spellings of one address, a client could pass the limit.
  - If you use a Redis ACL, allow the new keys `<keyPrefix>-sends:*` (default `otp:challenge-sends:*`).
  - If you call the Nest `controller.generateChallenge` directly, pass the response as the second argument.

### Patch Changes

- Updated dependencies [be39c10]
- Updated dependencies [37125e4]
- Updated dependencies [3c613cd]
- Updated dependencies [c1191dc]
  - @otp-service/core@0.2.0
  - @otp-service/redis-store@0.2.0
  - @otp-service/provider-email-resend@0.2.0
  - @otp-service/provider-sms-twilio@0.2.0

## 0.1.2

### Patch Changes

- Refresh npm `repository` and `homepage` metadata after GitHub rename to `otp-service-package` (published tarballs still pointed at `otp-service-package-v2`).
- Updated dependencies
  - @otp-service/core@0.1.2
  - @otp-service/redis-store@0.1.2
  - @otp-service/provider-sms-twilio@0.1.2
  - @otp-service/provider-email-resend@0.1.2

## 0.1.1

### Patch Changes

- Add consumer-focused README.md to each published package (npm landing page) and include it in the published tarball via `package.json` `files`.
- Updated dependencies
  - @otp-service/core@0.1.1
  - @otp-service/provider-email-resend@0.1.1
  - @otp-service/provider-sms-twilio@0.1.1
  - @otp-service/redis-store@0.1.1

## 0.1.0

### Minor Changes

- 6783ff4: Initial **0.1.0** public preview line. Semver **0.x** — APIs may still evolve; see repository **docs** (ADR-001 Node 22+, security guide).

### Patch Changes

- Updated dependencies [6783ff4]
  - @otp-service/core@0.1.0
  - @otp-service/provider-email-resend@0.1.0
  - @otp-service/provider-sms-twilio@0.1.0
  - @otp-service/redis-store@0.1.0
