---
"@otp-service/redis-store": minor
"@otp-service/starter": minor
---

**Fix:** challenge keys now always expire in Redis. With `redis` v4, the store passed an option that this client ignores without an error, so keys with a phone number or an email address stayed in Redis forever.

`RedisStoreClient` now needs only `del` and `eval`. `node-redis` v4, v5 and v6 work without a wrapper.

Old keys without an expiry stay until you delete them. To find them, scan your key prefix (default `otp:challenge:*`) for keys with a `TTL` of `-1`.
