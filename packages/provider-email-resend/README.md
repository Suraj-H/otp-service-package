# @otp-service/provider-email-resend

**`OtpDelivery`** adapter that sends OTP challenges via the [Resend](https://resend.com/) HTTP API. Implements [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) delivery contract.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/provider-email-resend @otp-service/core
```

## Usage

You supply a thin **`ResendHttpClient`** (typically `fetch`) and API configuration. The factory returns an **`OtpDelivery`** you pass to **`createOtpService`**.

```ts
import { createResendEmailProvider } from "@otp-service/provider-email-resend";

const delivery = createResendEmailProvider({
  apiKey: process.env.RESEND_API_KEY!,
  from: "OTP <otp@yourdomain.com>",
  httpClient: {
    post: (url, input) =>
      fetch(url, {
        method: "POST",
        headers: input.headers,
        body: input.body,
        signal: AbortSignal.timeout(10_000)
      }).then(async (response) => ({
        json: () => response.json(),
        status: response.status
      }))
  }
});
```

See **`CreateResendEmailProviderOptions`** in **`dist/index.d.ts`** for full fields (subject template, etc.).

## Recipient format

The recipient must be one plain address, for example `user@example.com`. `Name <user@example.com>`, lists and non-ASCII addresses give `INVALID_RECIPIENT`, and nothing is sent. Write an international domain in its ASCII form (`xn--…`).

## Message text

The default subject is `Your OTP`, and the default text is `Your OTP is 123456. It expires at …`. To change them, pass a `subjectFormatter` and a `textFormatter`. Do not put `purpose` or `recipient` in them if they come from the client: select the text from a fixed list on your server. See the [security guide](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#message-text).

## Failures

- A 4xx answer or no connection gives a `DEFINITIVE_FAILURE`: nothing was sent.
- A 5xx, 408 or 409 answer, a timeout or a broken connection gives `OUTCOME_UNKNOWN`: the user can still get the message.

Set a timeout in your HTTP client, and do not retry in it. See [When a send fails](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/delivery-failures.md).

## Security

- Store **`apiKey`** in secrets, never in client-side code.
- Use a verified sending domain in Resend.

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core)
- [`@otp-service/starter`](https://www.npmjs.com/package/@otp-service/starter) — **`createResendEmailOtpService`** composition

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
