# @otp-service/fastify

Fastify route handlers for OTP **generate** and **verify**, plus a small **error handler** helper, using an [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) **`OtpService`**.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/fastify @otp-service/core fastify
```

`fastify` is a **peer dependency** (`^5.0.0`).

## Usage

```ts
import Fastify from "fastify";
import {
  createGenerateChallengeHandler,
  createVerifyChallengeHandler,
  fastifyOtpErrorHandler
} from "@otp-service/fastify";

const app = Fastify();
app.post("/otp/generate", createGenerateChallengeHandler({ otpService }));
app.post("/otp/verify", createVerifyChallengeHandler({
  otpService,
  onVerified: async ({ purpose, recipient }, request, reply) => {
    // Use these values. The client controls the values in the request.
    if (purpose === "LOGIN") await startSession(reply, recipient); // your code
  }
}));
app.setErrorHandler(fastifyOtpErrorHandler);
```

### Request bodies

Same contract as Express helpers: **generate** expects `channel`, `purpose`, `recipient`; **verify** expects `challengeId`, `otp`. **generate** gives **429** with a `Retry-After` header when the recipient reached the send limit. With `fastifyOtpErrorHandler`, a missing or invalid field, and a recipient or channel that the provider refuses, give **422**. Optional **`mapBody`** customizes parsing.

### `onVerified`

`onVerified` is required. It runs on the server after a correct code and before the **200** response, with the `recipient`, `purpose` and `channel` that were verified. Log the user in there. It can set headers and cookies, but it must not send the response. The client gets only `challengeId` and `status`. If `onVerified` throws, the code stays used and the client gets no **200**.

For your own response body, for example a token, call `otpService.verifyChallenge` in your own route. See [Who was verified](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#who-was-verified).

## Exports

| Export | Purpose |
|--------|---------|
| `createGenerateChallengeHandler` | Fastify route handler |
| `createVerifyChallengeHandler` | Fastify route handler |
| `fastifyOtpErrorHandler` | Maps validation errors to HTTP responses |
| `FastifyOtpValidationError` | Validation error type |

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core)
- [`@otp-service/express`](https://www.npmjs.com/package/@otp-service/express) — same HTTP semantics on Express
- Guide: [docs/guides/frameworks/fastify.md](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/frameworks/fastify.md)

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
