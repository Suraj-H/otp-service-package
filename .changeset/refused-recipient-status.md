---
"@otp-service/express": patch
"@otp-service/fastify": patch
"@otp-service/nest": patch
---

`generate` answers `422` with `VALIDATION_ERROR` when the provider refuses the recipient format or the channel. Before, the answer was `500`. In Fastify this needs `fastifyOtpErrorHandler`, as for the other validation errors.
