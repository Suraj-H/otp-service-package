# @otp-service/express

Express **`RequestHandler`** factories for OTP **generate** and **verify** JSON endpoints, wired to an [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) **`OtpService`**.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/express @otp-service/core express
```

`express` is a **peer dependency** (`^4.21.0 || ^5.0.0`).

## Usage

```ts
import express from "express";
import {
  createGenerateChallengeHandler,
  createVerifyChallengeHandler
} from "@otp-service/express";

const app = express();
app.use(express.json());
app.post("/otp/generate", createGenerateChallengeHandler({ otpService }));
app.post("/otp/verify", createVerifyChallengeHandler({
  otpService,
  onVerified: async ({ purpose, recipient }, request, response) => {
    // Use these values. The client controls the values in the request.
    if (purpose === "LOGIN") await startSession(response, recipient); // your code
  }
}));
```

### Request bodies

- **POST generate** — `{ "channel": "email" | "sms", "purpose": string, "recipient": string }` → **201** with challenge metadata, or **429** with a `Retry-After` header when the recipient reached the send limit.
- **POST verify** — `{ "challengeId": string, "otp": string }` → **200** / **400** / **410** / **429** depending on outcome.
- A missing or invalid field, and a recipient or channel that the provider refuses, give **422**. Broken JSON never reaches the handlers: `express.json()` rejects it with **400**.

### `onVerified`

`onVerified` is required. It runs on the server after a correct code and before the **200** response, with the `recipient`, `purpose` and `channel` that were verified. Log the user in there. It can set headers and cookies, but it must not send the response. The client gets only `challengeId` and `status`. If `onVerified` throws, the code stays used and the client gets no **200**.

For your own response body, for example a token, call `otpService.verifyChallenge` in your own route. See [Who was verified](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#who-was-verified).

### `mapBody`

Optional **`mapBody`** in handler options adapts your API shape to these inputs.

## Exports

| Export | Purpose |
|--------|---------|
| `createGenerateChallengeHandler` | Express handler for generate |
| `createVerifyChallengeHandler` | Express handler for verify |
| `ExpressOtpValidationError` | Thrown for a missing or invalid field (mapped to **422** by handlers) |

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) — build `otpService`
- [`@otp-service/starter`](https://www.npmjs.com/package/@otp-service/starter) — Redis + provider composition
- Framework guides: [docs/guides/frameworks/express.md](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/frameworks/express.md)

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
