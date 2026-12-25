---
"@otp-service/core": minor
"@otp-service/provider-email-resend": minor
"@otp-service/provider-sms-twilio": minor
"@otp-service/starter": minor
---

**Fix:** a code that arrives now works, also when the provider sent it and then failed.

After a timeout, a broken connection, a 5xx or a broken answer, the user can still get the code. Before, `generateChallenge` threw without the `challengeId`, and after a 5xx it also removed the challenge, so the code could not work. Now it returns `CHALLENGE_CREATED`, and the HTTP routes answer `201`.

**New:** pass `onDeliveryUnknown` to log these failures. Without it, Node.js prints a warning. `deliveryOutcomeOf` helps you write your own delivery adapter.

**Breaking:**

- `generateChallenge` no longer throws for `OUTCOME_UNKNOWN`, or for an error of a custom adapter that is not an `OtpDeliveryError`. It throws only for `DEFINITIVE_FAILURE`. If you log or count these errors in a `catch`, move that code to `onDeliveryUnknown`.
- A 5xx, 408, 409 or 3xx answer is now `OUTCOME_UNKNOWN`. A refused connection, a DNS error and a connect timeout are now `DEFINITIVE_FAILURE`, and the challenge is removed.

Set a timeout in your HTTP client, and do not retry in it. See the guide "When a send fails".
