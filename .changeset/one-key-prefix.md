---
"@otp-service/redis-store": patch
"@otp-service/starter": patch
---

Documentation: use one `keyPrefix` for all OTP purposes of an app, because the send limit is counted for each prefix.
