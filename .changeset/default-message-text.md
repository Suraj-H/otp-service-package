---
"@otp-service/provider-sms-twilio": patch
"@otp-service/provider-email-resend": patch
---

The default message no longer contains the `purpose`. The text is now `Your OTP is 123456. It expires at …`, and the default email subject is `Your OTP`. If you want other text, pass a formatter, and read "Message Text" in the security guide first. **We recommend this update for all apps that use the default message.**
