# @otp-service/nest

## 0.3.0

### Minor Changes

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

## 0.2.1

### Patch Changes

- f91f2a8: README corrections only, no code change. The examples compile, the links in the core README work, broken JSON is documented as `400`, the starter README names the Redis 6.0 requirement, and the Twilio README no longer recommends API keys, which the adapter does not support.
- 897c4d6: `generate` answers `422` with `VALIDATION_ERROR` when the provider refuses the recipient format or the channel. Before, the answer was `500`. In Fastify this needs `fastifyOtpErrorHandler`, as for the other validation errors.
- Updated dependencies [f91f2a8]
  - @otp-service/core@0.2.1

## 0.2.0

### Minor Changes

- 2b27c72: **Fix:** `POST /otp/verify` now returns `200`, `400`, `410` or `429`, the same as the Express and Fastify packages. Before, Nest returned `201` for every result, also for a wrong OTP. A client that checked only for a 2xx status accepted a wrong OTP.

  **Breaking:** clients that expect `201` from verify need an update. If you call `controller.verifyChallenge` directly, pass the response as the second argument.

- c1191dc: **New, on by default:** one recipient gets at most 3 codes in any 10 minutes, for all purposes together. After that, `generateChallenge` returns `SEND_LIMIT_EXCEEDED` with `retryAfterSeconds`, and the HTTP routes answer `429` with a `Retry-After` header. Before, an attacker could request any number of codes, and each code gave new guesses. Change the limit with `policy.sendLimit`, or set it to `false`.

  **Breaking:**

  - `generateChallenge` has a second possible result. Check `status` before you use `challengeId`.
  - Custom stores need `takeSend`. See the `@otp-service/core` README.
  - Twilio recipients must be E.164 numbers (`+15551234567`). Resend recipients must be one plain ASCII address. Other formats give `INVALID_RECIPIENT`. With many spellings of one address, a client could pass the limit.
  - If you use a Redis ACL, allow the new keys `<keyPrefix>-sends:*` (default `otp:challenge-sends:*`).
  - If you call the Nest `controller.generateChallenge` directly, pass the response as the second argument.

### Patch Changes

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
