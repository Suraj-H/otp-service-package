import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { expect, it } from "vitest";

import { createExampleNestApp } from "../../examples/nest-sms/src/app.js";

it("supports the example Nest OTP flow through the dynamic module", async () => {
  const { delivery, module } = createExampleNestApp({ otpValues: ["123456"] });
  const app = await NestFactory.create(module, { logger: false });
  await app.listen(0, "127.0.0.1");
  const post = async (route: string, body: unknown) => {
    const response = await fetch(`${await app.getUrl()}/otp/${route}`, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    return { body: await response.json() as unknown, status: response.status };
  };

  try {
    expect(await post("generate", { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" })).toMatchObject({
      body: { status: "CHALLENGE_CREATED" },
      status: 201
    });
    const { challengeId, otp } = delivery.lastRequest();
    expect(otp).toBe("123456");
    expect(await post("verify", { challengeId, otp })).toEqual({ body: { challengeId, status: "VERIFIED" }, status: 200 });
  } finally {
    await app.close();
  }
});
