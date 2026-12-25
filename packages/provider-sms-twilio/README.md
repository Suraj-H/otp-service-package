# @otp-service/provider-sms-twilio

**`OtpDelivery`** adapter that sends OTP challenges via **Twilio Programmable SMS**. Implements [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) delivery contract.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/provider-sms-twilio @otp-service/core
```

## Usage

Provide **`TwilioHttpClient`** (usually `fetch` to Twilio’s API), account credentials, and **`from`** number.

```ts
import { createTwilioSmsProvider } from "@otp-service/provider-sms-twilio";

const delivery = createTwilioSmsProvider({
  accountSid: process.env.TWILIO_ACCOUNT_SID!,
  authToken: process.env.TWILIO_AUTH_TOKEN!,
  from: process.env.TWILIO_FROM!,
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

See **`CreateTwilioSmsProviderOptions`** in **`dist/index.d.ts`** for details.

## Recipient format

The recipient must be an E.164 number, for example `+15551234567`: a `+`, the country code and the number, without spaces or punctuation. Other formats give `INVALID_RECIPIENT`, and nothing is sent. Convert user input before you call `generateChallenge`.

## Message text

The default text is `Your OTP is 123456. It expires at …`. To change it, pass a `messageFormatter`. Do not put `purpose` or `recipient` in the text if they come from the client: select the text from a fixed list on your server. See the [security guide](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#message-text).

## Failures

- A 4xx answer or no connection gives a `DEFINITIVE_FAILURE`: nothing was sent.
- A 5xx, 408 or 409 answer, a timeout or a broken connection gives `OUTCOME_UNKNOWN`: the user can still get the message.

Set a timeout in your HTTP client, and do not retry in it. See [When a send fails](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/delivery-failures.md).

## Security

- Keep **`authToken`** server-side only.
- The adapter signs in with the account SID and the auth token. It does not support Twilio API keys.

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core)
- [`@otp-service/starter`](https://www.npmjs.com/package/@otp-service/starter) — **`createTwilioSmsOtpService`** composition

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
