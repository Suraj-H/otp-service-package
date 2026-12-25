---
"@otp-service/core": minor
"@otp-service/express": minor
"@otp-service/fastify": minor
"@otp-service/nest": minor
"@otp-service/provider-email-resend": minor
"@otp-service/provider-sms-twilio": minor
"@otp-service/redis-store": minor
"@otp-service/starter": minor
"@otp-service/testkit": minor
---

**New, on by default:** one recipient gets at most 3 codes in any 10 minutes, for all purposes together. After that, `generateChallenge` returns `SEND_LIMIT_EXCEEDED` with `retryAfterSeconds`, and the HTTP routes answer `429` with a `Retry-After` header. Before, an attacker could request any number of codes, and each code gave new guesses. Change the limit with `policy.sendLimit`, or set it to `false`.

**Breaking:**

- `generateChallenge` has a second possible result. Check `status` before you use `challengeId`.
- Custom stores need `takeSend`. See the `@otp-service/core` README.
- Twilio recipients must be E.164 numbers (`+15551234567`). Resend recipients must be one plain ASCII address. Other formats give `INVALID_RECIPIENT`. With many spellings of one address, a client could pass the limit.
- If you use a Redis ACL, allow the new keys `<keyPrefix>-sends:*` (default `otp:challenge-sends:*`).
- If you call the Nest `controller.generateChallenge` directly, pass the response as the second argument.
