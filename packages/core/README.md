# @otp-service/core

Framework-agnostic OTP challenge lifecycle for Node.js: generate a challenge, deliver the OTP out-of-band, verify attempts with policy (TTL, length, max attempts), and persist state behind a small store interface.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/core
```

## When to use this package

Use **`@otp-service/core`** when you want full control over storage, delivery, signing, and OTP generation. Pair it with:

- [`@otp-service/redis-store`](https://www.npmjs.com/package/@otp-service/redis-store) for Redis persistence
- [`@otp-service/provider-email-resend`](https://www.npmjs.com/package/@otp-service/provider-email-resend) or [`@otp-service/provider-sms-twilio`](https://www.npmjs.com/package/@otp-service/provider-sms-twilio) for delivery
- [`@otp-service/express`](https://www.npmjs.com/package/@otp-service/express), [`@otp-service/fastify`](https://www.npmjs.com/package/@otp-service/fastify), or [`@otp-service/nest`](https://www.npmjs.com/package/@otp-service/nest) for HTTP routes

For a pre-wired Redis + provider path, see [`@otp-service/starter`](https://www.npmjs.com/package/@otp-service/starter).

## Minimal usage

You must supply a **`ChallengeStore`**, **`OtpDelivery`**, **`OtpSigner`**, and **`OtpPolicy`**. The service exposes **`generateChallenge`** and **`verifyChallenge`**.

```ts
import { createOtpService, hmacOtpSigner } from "@otp-service/core";

const otpService = createOtpService({
  delivery: myDelivery,
  policy: {
    maxVerifyAttempts: 3,
    otpLength: 6,
    sendLimit: { maxSends: 3, windowSeconds: 600 }, // this is also the default
    ttlSeconds: 600
  },
  signer: hmacOtpSigner({ secret: process.env.OTP_SECRET! }),
  store: myStore
});

const result = await otpService.generateChallenge({
  channel: "email",
  purpose: "LOGIN",
  recipient: "user@example.com"
});

if (result.status === "SEND_LIMIT_EXCEEDED") {
  // Nothing was sent. Try again after result.retryAfterSeconds.
}
```

### When a send fails

- **Certainly not sent** (the provider refused, or there was no connection): `generateChallenge` throws the `OtpDeliveryError`, and no challenge stays in the store.
- **Unknown** (timeout, broken connection, 5xx): the user can still get the code, so you get `CHALLENGE_CREATED` as usual. Pass `onDeliveryUnknown: (error, challengeId) => …` to log the error. Without it, Node.js prints a warning.

The table of all failures, and the rules for timeouts and retries: [When a send fails](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/delivery-failures.md).

### Verify

```ts
const verified = await otpService.verifyChallenge({ challengeId, otp });

if (verified.status === "VERIFIED" && verified.purpose === "LOGIN") {
  await logIn(verified.recipient); // your code
}
```

Use `recipient`, `purpose` and `channel` from the result. They are the values that `generateChallenge` got. Do not use a phone number, email address or purpose from the verify request, because the client controls it. Do not send the full result to the client: it contains personal data. See [Who was verified](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md#who-was-verified).

### Send limit

One recipient gets at most 3 codes in any 10 minutes. The limit is for all purposes together, because the purpose often comes from the client. A send that fails also counts.

Set `policy.sendLimit` to change it. Use `false` only if your app limits sends itself: without a limit, an attacker gets new guesses with each new code.

The limit ignores letter case and outer spaces. If you write your own `OtpDelivery`, accept only one spelling of each address, for example only E.164 phone numbers. For other formats, throw an `OtpDeliveryError` with the code `INVALID_RECIPIENT`, and the HTTP packages answer `422`.

### Custom `ChallengeStore`

A store has four methods. `takeAttempt`, `delete` and `takeSend` must each be **one atomic operation** in your database. If they are not, parallel requests can pass the limits.

| Method | Must do |
| ------ | ------- |
| `create(record)` | Save the record until `expiresAt` |
| `takeAttempt(challengeId)` | Lower `attemptsRemaining` by one (not below 0), and return the full record **from before** the change. Return `null` if there is no record. `verifyChallenge` throws if `channel`, `purpose` or `recipient` is missing |
| `delete(challengeId)` | Return `true` only for the call that removed the record |
| `takeSend(key, maxSends, windowMilliseconds)` | Count one send and return `0`, or count nothing and return the milliseconds until the next send is possible |

SQL example for `takeAttempt` (PostgreSQL): lock the row with `SELECT … FOR UPDATE`, then update it in the same transaction.

**Upgrade from 0.1:** replace `get` and `update` with `takeAttempt`, return a boolean from `delete`, and add `takeSend`. To limit sends in your app only, set `sendLimit: false`. Then `takeSend` is never called.

## Main exports


| Export                                                  | Role                                 |
| ------------------------------------------------------- | ------------------------------------ |
| `createOtpService`                                      | Build the headless OTP service       |
| `DEFAULT_SEND_LIMIT`                                    | 3 sends in 600 seconds               |
| `hmacOtpSigner`                                         | HMAC-based OTP hashing for storage   |
| `OtpDeliveryError`                                      | Typed delivery failure from adapters |
| `deliveryOutcomeOf`                                     | For adapters: was a message sent?    |
| Types: `ChallengeStore`, `OtpDelivery`, `OtpService`, … | Implement or consume contracts       |


See **TypeScript definitions** in the published `dist/` for full shapes.

## Documentation

- Monorepo overview: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Security notes: [docs/guides/security.md](https://github.com/Suraj-H/otp-service-package/blob/main/docs/guides/security.md)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)

## Stability

**0.x** — APIs may evolve; pin versions in production until you are comfortable with upgrades.