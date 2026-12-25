# Security Notes

This package family is designed to make the safe path the easy path, but consuming services still own secrets, runtime boundaries, and request-level auth decisions.

## Guarantees

The current implementation is designed so that:

- OTP values are not persisted in plaintext
- OTP comparison uses a constant-time path through the signer
- parallel verify requests cannot pass the attempt limit or use one OTP twice (see [invariants.md](../invariants.md) for the proof and its assumptions)
- one recipient gets at most 3 codes in 10 minutes by default, also with parallel requests and with a different `purpose` in each request
- a `VERIFIED` result says which recipient, purpose and channel were verified, from the store and not from the verify request
- the ready-made verify routes do not send the recipient or the purpose back to the client
- Redis stores challenge metadata plus the OTP hash, not the OTP itself
- framework packages do not add OTP logic outside the core lifecycle
- provider adapters validate provider responses instead of trusting them blindly

## Consumer Responsibilities

You still need to:

- log in the verified recipient, for the verified purpose (see [Who was verified](#who-was-verified))
- inject the signer secret from your own secret-management path
- authenticate and authorize your OTP endpoints
- limit requests per client, for example per IP address: the send limit is per recipient, so it does not stop one client that requests codes for many recipients
- avoid logging raw request bodies that may contain submitted OTPs
- log provider failures safely: use `onDeliveryUnknown`, and do not log `error.cause` without a check (see [delivery-failures.md](delivery-failures.md))

## Who was verified

A correct code proves one thing: the person can read messages for the recipient that `generateChallenge` got. Use the recipient and the purpose from the library. The client controls the verify request, so a phone number, email address or purpose in it proves nothing.

With the ready-made routes, do this in `onVerified`:

```ts
createVerifyChallengeHandler({
  otpService,
  onVerified: async ({ purpose, recipient }, request, response) => {
    if (purpose !== "LOGIN") return;
    await startSession(response, recipient); // your code
  }
});
```

In your own route, use the result of `verifyChallenge`:

```ts
const result = await otpService.verifyChallenge({ challengeId, otp });
if (result.status === "VERIFIED" && result.purpose === "LOGIN") {
  return { token: await createToken(result.recipient) }; // your code
}
```

- **Check the purpose.** The generate request often comes from the client, so the client can choose any purpose.
- **Finish on the server, in the same request.** Do not let the client send "I am verified" in a second request.
- **Compare addresses in one format.** `recipient` is the text that `generateChallenge` got. For example, the letter case of an email address can be different from the one in your database.
- **Do not send the full result to the client or to your logs.** It contains a phone number or an email address.

## Secrets

The signer secret should come from your existing secret-management mechanism:

- environment variables
- cloud secret manager
- Vault or equivalent internal tooling

Do not hardcode signer secrets in source, examples outside local development, or test fixtures that mimic production config.

## Message Text

`purpose` and `recipient` often come from the client. The default SMS and email texts do not contain them.

If you write a `messageFormatter`, `subjectFormatter` or `textFormatter`, do not put these values in the message. To write a different text for each purpose, select it from a fixed list on your server:

```ts
const texts = new Map([
  ["LOGIN", "Your login code is"],
  ["RESET", "Your password reset code is"]
]);

const messageFormatter = (request: DeliveryRequest) => `${texts.get(request.purpose) ?? "Your code is"} ${request.otp}.`;
```

If you put the text in HTML, escape every value that is not from your server.

## Logging

Do not log:

- generated OTP values
- raw verify request bodies
- provider request payloads without redaction

Provider adapters may legitimately contain the OTP in the outbound delivery request body. That is necessary for SMS/email delivery, but it should remain inside the provider boundary and not become part of application logs.

## Redis

Redis is the short-lived source of truth for challenge state in v1. Redis 6.0 or later is required, and the `EVAL` command must be allowed. If you limit keys with a Redis ACL, allow `<keyPrefix>:*` and `<keyPrefix>-sends:*`.

Recommended practice:

- use one key prefix, and one OTP service, for all OTP purposes of an app. The send limit is counted for each key prefix, so with 3 prefixes one recipient can get 3 times the codes
- to keep the purposes apart, check the `purpose` of the `VERIFIED` result (see [Who was verified](#who-was-verified))
- keep TTL short unless your product requirement says otherwise
- avoid reusing OTP Redis namespaces across unrelated apps

## Safe Defaults

Current starter defaults:

- `otpLength: 6`
- `ttlSeconds: 600`
- `maxVerifyAttempts: 3`
- `sendLimit: { maxSends: 3, windowSeconds: 600 }`

With these defaults, an attacker has about 1,300 guesses per day against one recipient. The chance to guess a 6-digit code is about 0.13% per day. Without the send limit, the number of guesses has no limit.

The send limit has a cost: anyone who can call your generate route can use the 3 sends of a recipient, and then the real user must wait. A limit per client makes this harder.

Those defaults are intentionally conservative enough for common login and verification flows, but they are not a substitute for product-specific threat modeling.
