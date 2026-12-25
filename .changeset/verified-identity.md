---
"@otp-service/core": minor
"@otp-service/express": minor
"@otp-service/fastify": minor
"@otp-service/nest": minor
"@otp-service/starter": minor
---

**A `VERIFIED` result now says who was verified, and for what.** It has `recipient`, `purpose` and `channel`, exactly as `generateChallenge` got them. Use these values to log a user in. Do not use a recipient or purpose from the verify request, because the client controls it.

**Breaking:**

- Express, Fastify and Nest: the verify route needs `onVerified`. It runs on the server after a correct code and before the `200` response. Log the user in there. The HTTP response did not change: the client still gets only `challengeId` and `status`.
- Your own routes: do not send the full `verifyChallenge` result to the client. It now contains the recipient.
- Nest: `createOtpController(pathPrefix)` is now `createOtpController({ onVerified, pathPrefix })`. If you call `controller.verifyChallenge` directly, pass the request as the third argument.
- Custom stores: `verifyChallenge` throws if `takeAttempt` returns a record without its `channel`, `purpose` or `recipient`.

Redis needs no migration. Codes that 0.2 sent stay valid after the upgrade.
