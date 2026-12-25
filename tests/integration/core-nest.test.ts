import "reflect-metadata";

import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";

import { createExampleNestApp } from "../../examples/nest-sms/src/app.js";

describe("core + nest integration", () => {
  it("supports the example Nest OTP flow through the dynamic module", async () => {
    const { controller: ControllerClass, delivery, module } = createExampleNestApp({
      otpValues: ["123456"]
    });

    const moduleRef = await Test.createTestingModule({
      imports: [module]
    }).compile();

    const controller = moduleRef.get(ControllerClass);

    const response = { header: () => undefined, status: () => undefined };
    const generateResult = await controller.generateChallenge(
      { channel: "sms", purpose: "LOGIN", recipient: "+15551234567" },
      response
    );

    expect(generateResult.status).toBe("CHALLENGE_CREATED");
    const { challengeId, otp } = delivery.lastRequest();
    expect(otp).toBe("123456");

    await expect(
      controller.verifyChallenge({ challengeId, otp }, response)
    ).resolves.toEqual({
      challengeId,
      status: "VERIFIED"
    });
  });
});
