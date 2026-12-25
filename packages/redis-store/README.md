# @otp-service/redis-store

Redis-backed implementation of [`@otp-service/core`](https://www.npmjs.com/package/@otp-service/core) **`ChallengeStore`** for OTP challenge records (create, take an attempt, delete).

**ESM only** · **Node.js ≥ 22** · **License:** MIT

## Install

```bash
npm install @otp-service/redis-store @otp-service/core
```

Needs **Redis 6.0 or later**, with the `EVAL` command allowed. Bring your own **Redis client** that matches the small **`RedisStoreClient`** interface (`del`, `eval`, and `set` with a TTL).

## Usage

```ts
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

A **`node-redis`** client (v5 or later) fits as is. For **`ioredis`**, pass a wrapper:

```ts
const client: RedisStoreClient = {
  del: (key) => redis.del(key),
  eval: (script, { arguments: args, keys }) => redis.eval(script, keys.length, ...keys, ...args),
  set: (key, value, { expiration }) => redis.set(key, value, "EX", expiration.value)
};
```

`eval` must send the script to Redis. Do not replace it with a separate read and write: the attempt limit needs one atomic step.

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
