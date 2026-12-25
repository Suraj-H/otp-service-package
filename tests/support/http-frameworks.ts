import "reflect-metadata";

import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import express from "express";
import Fastify from "fastify";

import type { OtpService, VerifiedChallenge } from "@otp-service/core";
import * as expressOtp from "@otp-service/express";
import * as fastifyOtp from "@otp-service/fastify";
import { createNestOtpModule } from "@otp-service/nest";

/** The part of `onVerified` that is the same in every framework. */
export type OnVerified = (
  verified: VerifiedChallenge,
  response: { header(name: string, value: string): unknown }
) => Promise<void> | void;

export interface RunningApp {
  close(): Promise<unknown>;
  url: string;
}

/** Every supported framework must give the same HTTP answers. Add a new framework package here. */
export const frameworks: Record<string, (otpService: OtpService, onVerified: OnVerified) => Promise<RunningApp>> = {
  express: async (otpService, onVerified) => {
    const app = express();
    app.use(express.json());
    app.post("/otp/generate", expressOtp.createGenerateChallengeHandler({ otpService }));
    app.post("/otp/verify", expressOtp.createVerifyChallengeHandler({ onVerified: (verified, _request, response) => onVerified(verified, response), otpService }));
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    return {
      close: () => new Promise((resolve) => server.close(resolve)),
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    };
  },
  fastify: async (otpService, onVerified) => {
    const app = Fastify();
    app.setErrorHandler(fastifyOtp.fastifyOtpErrorHandler);
    app.post("/otp/generate", fastifyOtp.createGenerateChallengeHandler({ otpService }));
    app.post("/otp/verify", fastifyOtp.createVerifyChallengeHandler({ onVerified: (verified, _request, reply) => onVerified(verified, reply), otpService }));
    return { close: () => app.close(), url: await app.listen({ host: "127.0.0.1", port: 0 }) };
  },
  "nest on express": async (otpService, onVerified) => {
    const app = await NestFactory.create(createNestOtpModule({ onVerified: (verified, _request, response) => onVerified(verified, response), otpService }), { logger: false });
    await app.listen(0, "127.0.0.1");
    return { close: () => app.close(), url: await app.getUrl() };
  },
  "nest on fastify": async (otpService, onVerified) => {
    const app = await NestFactory.create(createNestOtpModule({ onVerified: (verified, _request, response) => onVerified(verified, response), otpService }), new FastifyAdapter(), { logger: false });
    await app.listen(0, "127.0.0.1");
    return { close: () => app.close(), url: await app.getUrl() };
  }
};
