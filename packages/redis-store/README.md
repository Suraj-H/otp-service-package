# @otp-service/redis-store

Redis-backed implementation of [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) **`ChallengeStore`** for OTP challenge records (create, take an attempt, delete) and for the send limit.

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/redis-store @otp-service/core
```

Needs **Redis 6.0 or later**, with the `EVAL` command allowed. Bring your own **Redis client** that matches the small **`RedisStoreClient`** interface (`del` and `eval`).

## Usage

```ts
import { createOtpService } from "@otp-service/core";
import { createRedisChallengeStore } from "@otp-service/redis-store";

const store = createRedisChallengeStore({
  client: redisClient,
  keyPrefix: "otp:myapp"
});

const otpService = createOtpService({
  store,
  delivery,
  signer,
  policy,
  /* ... */
});
```

A **`node-redis`** client (v4 or later) fits as is. For **`ioredis`**, pass a wrapper:

```ts
import type { RedisStoreClient } from "@otp-service/redis-store";

const client: RedisStoreClient = {
  del: (key) => redis.del(key),
  eval: (script, { arguments: args, keys }) => redis.eval(script, keys.length, ...keys, ...args)
};
```

`eval` must send the script to Redis. Do not replace it with a separate read and write: the limits need one atomic step.

The store uses the keys `<keyPrefix>:*` for challenges and `<keyPrefix>-sends:*` for the send limit. If you use a Redis ACL, allow both. All keys expire.

Use one `keyPrefix` for all OTP purposes of an app. The send limit is counted for each prefix, so more prefixes give one recipient more codes.

## Exports

| Export | Purpose |
|--------|---------|
| `createRedisChallengeStore` | Factory returning a `ChallengeStore` |
| `RedisStoreClient` | Port your Redis driver implements |
| `CreateRedisChallengeStoreOptions` | Configuration type |

## Related packages

- [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core)
- [`@otp-service/starter`](https://www.npmjs.com/package/@otp-service/starter) — wires Redis + providers for you

## Links

- Repository: [github.com/Suraj-H/otp-service-package](https://github.com/Suraj-H/otp-service-package)
- Issues: [github.com/Suraj-H/otp-service-package/issues](https://github.com/Suraj-H/otp-service-package/issues)
