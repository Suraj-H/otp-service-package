---
"@otp-service/core": patch
"@otp-service/express": patch
"@otp-service/nest": patch
"@otp-service/provider-sms-twilio": patch
"@otp-service/redis-store": patch
"@otp-service/starter": patch
---

README corrections only, no code change. The examples compile, the links in the core README work, broken JSON is documented as `400`, the starter README names the Redis 6.0 requirement, and the Twilio README no longer recommends API keys, which the adapter does not support.
