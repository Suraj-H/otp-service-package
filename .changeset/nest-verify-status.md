---
"@otp-service/nest": minor
---

**Fix:** `POST /otp/verify` now returns `200`, `400`, `410` or `429`, the same as the Express and Fastify packages. Before, Nest returned `201` for every result, also for a wrong OTP. A client that checked only for a 2xx status accepted a wrong OTP.

**Breaking:** clients that expect `201` from verify need an update. If you call `controller.verifyChallenge` directly, pass the response as the second argument.
