# When a Send Fails

A failed request to Twilio or Resend does not always mean that no message was sent. This page shows what the library does, and what your app must do.

## The rule

- **The user can have the code:** `generateChallenge` returns `CHALLENGE_CREATED` with the `challengeId`, so the code works. Your `onDeliveryUnknown` hook gets the error.
- **The message was certainly not sent:** `generateChallenge` throws an `OtpDeliveryError` with `deliveryOutcome: "DEFINITIVE_FAILURE"`. No challenge stays in the store.

`CHALLENGE_CREATED` never means that the message arrived. This is also true without an error: the provider only accepts the message. So always show "Send a new code" next to the code field.

## Each failure

| What the provider does | Sent? | `generateChallenge` | Challenge | HTTP routes |
| --- | --- | --- | --- | --- |
| Gets no request: the adapter refuses the recipient format or the channel | No | throws | removed | 422 |
| Refuses with a 4xx (not 408 or 409), also 429 | No | throws | removed | 500 from your error handler |
| Cannot be reached: DNS error, connection refused, connect timeout | No | throws | removed | 500 from your error handler |
| Answers 5xx, 408, 409 or 3xx | Unknown | `CHALLENGE_CREATED` | kept | 201 |
| Gives no answer before your timeout | Unknown | `CHALLENGE_CREATED` | kept | 201 |
| Breaks the connection after the request | Unknown | `CHALLENGE_CREATED` | kept | 201 |
| Answers 2xx with a broken body or without a message ID | Probably | `CHALLENGE_CREATED` | kept | 201 |

A body that cannot be read changes nothing for a 4xx or 5xx: the status decides.

**Every row uses one send of the recipient's limit**, also when nothing was sent. If refusals were free, a client could send any number of requests to your provider account. A refused address format counts only for that wrong text, not for the correct address.

## What your app must do

1. **Log the unknown failures.** Without the hook, Node.js prints an `OtpDeliveryWarning`.

   ```ts
   const otpService = createTwilioSmsOtpService({
     // ...
     onDeliveryUnknown: (error, challengeId) => logger.error({ challengeId, code: (error as { code?: string }).code })
   });
   ```

   Do not log all of `error`: `error.cause` can contain the answer of the provider.

2. **Set a timeout in your HTTP client**, for example `signal: AbortSignal.timeout(10_000)`. Without it, `fetch` in Node.js waits up to 5 minutes. The user can have the code by then, but the browser does not have the `challengeId`.

3. **Do not retry in your HTTP client.** The user can get a second message. A retry also hides the first result: if the first request was sent but timed out, and the retry gets a 429, the library sees only the 429 and removes the challenge.

4. **To try again, call `generateChallenge` again**, when the user asks for it. This makes a new code with a new `challengeId`, and the user must type the newest code.

## Your own delivery adapter

Throw an `OtpDeliveryError` with `DEFINITIVE_FAILURE` only if it is certain that nothing was sent. Every other error counts as unknown. For an HTTP provider, `deliveryOutcomeOf({ status })` and `deliveryOutcomeOf({ error })` from `@otp-service/core` apply the table above.

## Sources

What the providers say:

- **Twilio, 500:** the cause is an error in the server or a timeout in the API. If you send the request again, a customer can receive more than one message. ([error 20500](https://www.twilio.com/docs/api/errors/20500))
- **Twilio, 429:** the request was not processed, and a retry is safe. ([error 20429](https://www.twilio.com/docs/api/errors/20429))
- **Twilio, connections:** a retry is safe if the connection was never made. A connection that closes later is like a 500. ([Twilio blog](https://www.twilio.com/blog/so-you-want-write-http-client))
- **Resend, 500 and 503:** "try again later". The page does not say if the email was sent. ([errors](https://resend.com/docs/api-reference/errors))
- **Resend, 409:** another request with the same idempotency key is in progress. ([idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys))

What we conclude, without a statement from the provider: 408, 409 from Twilio, 3xx, 502, 503 and 504 are unknown, because a proxy or a slow server can answer after the message was accepted. For Resend, all 5xx are unknown for the same reason. A 4xx other than 408 and 409 is a refusal. We did not make the live providers fail.

Resend has idempotency keys, which make a retry safe. The library does not use them, because it sends each request one time. We found no such key in the documentation of the Twilio Messages API.
