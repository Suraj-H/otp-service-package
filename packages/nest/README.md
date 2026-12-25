# @otp-service/nest

NestJS **`DynamicModule`** factory and controller helper to expose OTP **generate** / **verify** routes backed by an [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) **`OtpService`**.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/nest @otp-service/core @nestjs/common @nestjs/core reflect-metadata rxjs
```

Peers: **`@nestjs/common`** and **`@nestjs/core`** `^11.0.0`. Use **`reflect-metadata`** and **`rxjs`** as required by your Nest app.

## Usage

Pass a ready-built **`OtpService`** from [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core). The dynamic module registers the controller and the service token internally.

```ts
import { Module } from "@nestjs/common";
import { createNestOtpModule } from "@otp-service/nest";

const otpModule = createNestOtpModule({
  pathPrefix: "otp",
  otpService,
  onVerified: async ({ purpose, recipient }, request, response) => {
    // Use these values. The client controls the values in the request.
    if (purpose === "LOGIN") await startSession(response, recipient); // your code
  }
});

@Module({
  imports: [otpModule]
})
export class AppModule {}
```

The module adds **`POST /otp/generate`** (**201**, or **429** with a `Retry-After` header when the recipient reached the send limit) and **`POST /otp/verify`** (**200** / **400** / **410** / **429** depending on the outcome). A missing or invalid field, and a recipient or channel that the provider refuses, give **422**. Nest rejects broken JSON with **400**.

### `onVerified`

`onVerified` is required. It runs on the server after a correct code and before the **200** response, with the `recipient`, `purpose` and `channel` that were verified. Log the user in there. It can set headers and cookies, but it must not send the response. The client gets only `challengeId` and `status`. If `onVerified` throws, the code stays used and the client gets no **200**.

For your own response body, for example a token, call `otpService.verifyChallenge` in your own controller. See [Who was verified](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#who-was-verified).

In TypeScript you can give `request` and `response` the types of your HTTP adapter, for example `Request` and `Response` from `express`.

### Advanced

For tests or advanced wiring you can also use **`createOtpController({ onVerified, pathPrefix })`** and **`OTP_SERVICE_TOKEN`**; see **`CreateNestOtpModuleOptions`** in **`dist/index.d.ts`**.

## Exports

| Export | Purpose |
|--------|---------|
| `createNestOtpModule` | `DynamicModule` with controller + `OtpService` provider |
| `createOtpController` | Standalone controller class factory |
| `OTP_SERVICE_TOKEN` | DI token for `OtpService` |

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core)
- Guide: [docs/guides/frameworks/nest.md](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/frameworks/nest.md)

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
