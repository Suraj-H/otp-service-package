---
"@otp-service/provider-email-resend": patch
"@otp-service/provider-sms-twilio": patch
---

**Fix:** an error in your own message formatter is now `MESSAGE_FORMAT_ERROR`, with `retryable: false`, and the challenge is removed. Before, it looked like a network error that you can retry.
