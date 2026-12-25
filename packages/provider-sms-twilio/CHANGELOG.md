# @otp-service/provider-sms-twilio

## 0.3.0

### Minor Changes

- a5aa76d: **Fix:** a code that arrives now works, also when the provider sent it and then failed.
  
  After a timeout, a broken connection, a 5xx or a broken answer, the user can still get the code. Before, `generateChallenge` threw without the `challengeId`, and after a 5xx it also removed the challenge, so the code could not work. Now it returns `CHALLENGE_CREATED`, and the HTTP routes answer `201`.
  
  **New:** pass `onDeliveryUnknown` to log these failures. Without it, Node.js prints a warning. `deliveryOutcomeOf` helps you write your own delivery adapter.
  
  **Breaking:**
  
  - `generateChallenge` no longer throws for `OUTCOME_UNKNOWN`, or for an error of a custom adapter that is not an `OtpDeliveryError`. It throws only for `DEFINITIVE_FAILURE`. If you log or count these errors in a `catch`, move that code to `onDeliveryUnknown`.
  - A 5xx, 408, 409 or 3xx answer is now `OUTCOME_UNKNOWN`. A refused connection, a DNS error and a connect timeout are now `DEFINITIVE_FAILURE`, and the challenge is removed.
  
  Set a timeout in your HTTP client, and do not retry in it. See the guide "When a send fails".

### Patch Changes

- Updated dependencies [a5aa76d]
- Updated dependencies [df8ef57]
  - @otp-service/core@0.3.0

## 0.2.1

### Patch Changes

- f91f2a8: README corrections only, no code change. The examples compile, the links in the core README work, broken JSON is documented as `400`, the starter README names the Redis 6.0 requirement, and the Twilio README no longer recommends API keys, which the adapter does not support.
- 897c4d6: The default message no longer contains the `purpose`. The text is now `Your OTP is 123456. It expires at …`, and the default email subject is `Your OTP`. If you want other text, pass a formatter, and read "Message Text" in the security guide first. **We recommend this update for all apps that use the default message.**
- Updated dependencies [f91f2a8]
  - @otp-service/core@0.2.1

## 0.2.0

### Minor Changes

- c1191dc: **New, on by default:** one recipient gets at most 3 codes in any 10 minutes, for all purposes together. After that, `generateChallenge` returns `SEND_LIMIT_EXCEEDED` with `retryAfterSeconds`, and the HTTP routes answer `429` with a `Retry-After` header. Before, an attacker could request any number of codes, and each code gave new guesses. Change the limit with `policy.sendLimit`, or set it to `false`.

  **Breaking:**

  - `generateChallenge` has a second possible result. Check `status` before you use `challengeId`.
  - Custom stores need `takeSend`. See the `@otp-service/core` README.
  - Twilio recipients must be E.164 numbers (`+15551234567`). Resend recipients must be one plain ASCII address. Other formats give `INVALID_RECIPIENT`. With many spellings of one address, a client could pass the limit.
  - If you use a Redis ACL, allow the new keys `<keyPrefix>-sends:*` (default `otp:challenge-sends:*`).
  - If you call the Nest `controller.generateChallenge` directly, pass the response as the second argument.

### Patch Changes

- 37125e4: **Fix:** an error in your own message formatter is now `MESSAGE_FORMAT_ERROR`, with `retryable: false`, and the challenge is removed. Before, it looked like a network error that you can retry.
- Updated dependencies [be39c10]
- Updated dependencies [c1191dc]
  - @otp-service/core@0.2.0

## 0.1.2

### Patch Changes

- Refresh npm `repository` and `homepage` metadata after GitHub rename to `otp-service-package` (published tarballs still pointed at `otp-service-package-v2`).
- Updated dependencies
  - @otp-service/core@0.1.2

## 0.1.1

### Patch Changes

- Add consumer-focused README.md to each published package (npm landing page) and include it in the published tarball via `package.json` `files`.
- Updated dependencies
  - @otp-service/core@0.1.1

## 0.1.0

### Minor Changes

- 6783ff4: Initial **0.1.0** public preview line. Semver **0.x** — APIs may still evolve; see repository **docs** (ADR-001 Node 22+, security guide).

### Patch Changes

- Updated dependencies [6783ff4]
  - @otp-service/core@0.1.0
