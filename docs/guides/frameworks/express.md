# Express Adoption

Use `@otp-service/express` when your service already owns its Express routes and only needs OTP-specific request mapping plus response semantics.

## What It Provides

- `createGenerateChallengeHandler(...)`
- `createVerifyChallengeHandler(...)`
- `ExpressOtpValidationError`

## HTTP Semantics

Generate responses map to:

- `CHALLENGE_CREATED` -> `201`
- `SEND_LIMIT_EXCEEDED` -> `429` with a `Retry-After` header
- the send failed, but the user can still get the code -> `201`, the same as `CHALLENGE_CREATED` (see [When a send fails](../delivery-failures.md))
- the provider answered 4xx, or there was no connection -> `500` from your Express error handler
- validation errors, and a recipient or channel that the provider refuses -> `422`

Verify responses map to:

- `VERIFIED` -> `200`
- `INVALID` -> `400`
- `EXPIRED` -> `410`
- `ATTEMPTS_EXCEEDED` -> `429`
- validation errors -> `422`

## Example

```ts
app.post("/otp/generate", createGenerateChallengeHandler({ otpService }));
app.post("/otp/verify", createVerifyChallengeHandler({
  otpService,
  onVerified: async ({ purpose, recipient }, request, response) => {
    // Use these values. The client controls the values in the request.
    if (purpose === "LOGIN") await startSession(response, recipient); // your code
  }
}));
```

## After a correct code

`onVerified` is required. It runs on the server after a correct code and before the **200** response, with the `recipient`, `purpose` and `channel` that were verified. Log the user in there. It can set headers and cookies, but it must not send the response. The client gets only `challengeId` and `status`. If `onVerified` throws, the code stays used and the client gets no **200**.

For your own response body, for example a token, call `otpService.verifyChallenge` in your own route. See [Who was verified](../security.md#who-was-verified).

## Reference

- example app: [examples/express-sms](../../../examples/express-sms/README.md)
- quickstart path: [examples/starter-express-sms](../../../examples/starter-express-sms/README.md)
