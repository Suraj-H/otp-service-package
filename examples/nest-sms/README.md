# Nest SMS Example

This example shows how to wire the OTP core into a Nest application using a dynamic OTP module.

## Run

```bash
pnpm install
pnpm --dir examples/nest-sms dev
```

Verification:

```bash
pnpm exec vitest run tests/integration/core-nest.test.ts
```

## Routes

- `POST /otp/generate`
- `POST /otp/verify`
- `GET /me`: the recipient of the session. `onVerified` starts the session with the recipient that the library verified

The example uses the testkit in-memory store and recording delivery so the flow is easy to inspect locally.
