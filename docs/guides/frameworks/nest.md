# Nest Adoption

Use `@otp-service/nest` when your service already uses Nest and wants OTP routes via a dynamic module instead of hand-writing controller glue.

## What It Provides

- `createNestOtpModule(...)`
- `createOtpController(...)`
- `OTP_SERVICE_TOKEN`

## Example Shape

```ts
const otpModule = createNestOtpModule({
  otpService,
  onVerified: async ({ purpose, recipient }, request, response) => {
    // Use these values. The client controls the values in the request.
    if (purpose === "LOGIN") await startSession(response, recipient); // your code
  }
});

@Module({
  imports: [otpModule]
})
class AppModule {}
```

The package keeps OTP lifecycle behavior in `core`. Nest only contributes the module and controller integration layer.

## HTTP Semantics

The routes are `POST /otp/generate` and `POST /otp/verify`. The status codes are the same as in the Express and Fastify packages, on both Nest HTTP adapters:

- `CHALLENGE_CREATED` -> `201`
- `SEND_LIMIT_EXCEEDED` -> `429` with a `Retry-After` header
- the send failed, but the user can still get the code -> `201`, the same as `CHALLENGE_CREATED` (see [When a send fails](../delivery-failures.md))
- the provider answered 4xx, or there was no connection -> `500` from Nest, or the status of your own exception filter
- `VERIFIED` -> `200`
- `INVALID` -> `400`
- `EXPIRED` -> `410`
- `ATTEMPTS_EXCEEDED` -> `429`
- validation errors, and a recipient or channel that the provider refuses -> `422` (`UnprocessableEntityException` with a `VALIDATION_ERROR` payload)

## After a correct code

`onVerified` is required. It runs on the server after a correct code and before the **200** response, with the `recipient`, `purpose` and `channel` that were verified. Log the user in there. It can set headers and cookies, but it must not send the response. The client gets only `challengeId` and `status`. If `onVerified` throws, the code stays used and the client gets no **200**.

For your own response body, for example a token, call `otpService.verifyChallenge` in your own controller. See [Who was verified](../security.md#who-was-verified).

## Reference

- example app: [examples/nest-sms](../../../examples/nest-sms/README.md)
