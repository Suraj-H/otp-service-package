import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";

import { describe, expect, it } from "vitest";

const examplesDir = path.resolve(import.meta.dirname, "../../examples");
const examples = readdirSync(examplesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

/** The other tests import the example code through Vitest. Only this one uses the documented command. */
describe("examples", () => {
  it.concurrent.each(examples)("%s starts with its dev script and completes an OTP flow", async (name) => {
    const port = await freePort();
    const server = spawn(process.execPath, devCommand(name), {
      cwd: path.join(examplesDir, name),
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const exited = once(server, "exit");
    let output = "";
    const started = new Promise<void>((resolve) => {
      for (const stream of [server.stdout, server.stderr]) {
        stream.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          if (output.includes(`:${port}`)) {
            resolve();
          }
        });
      }
    });

    try {
      await Promise.race([
        started,
        exited.then(() => Promise.reject(new Error(`${name} stopped before it was ready:\n${output}`)))
      ]);

      const recipient = name.includes("email") ? "user@example.com" : "+15551234567";
      const generated = await post(port, "generate", {
        channel: name.includes("email") ? "email" : "sms",
        purpose: "LOGIN",
        recipient
      });
      expect(generated.status).toBe(201);
      const { challengeId } = generated.body as { challengeId: string };

      expect((await post(port, "verify", { challengeId, otp: "999999" })).status).toBe(400);
      const verified = await post(port, "verify", { challengeId, otp: "123456", recipient: "someone else" });
      expect(verified.status).toBe(200);

      const me = `http://127.0.0.1:${port}/me`;
      expect((await fetch(me)).status).toBe(401);
      const profile = await fetch(me, { headers: { cookie: verified.cookie } });
      expect(await profile.json()).toEqual({ recipient });
    } finally {
      server.kill();
      await exited;
    }
  }, 30_000);
});

/** Runs the dev script without pnpm in between, so that `kill` reaches the server itself. */
function devCommand(name: string): string[] {
  const manifest = JSON.parse(readFileSync(path.join(examplesDir, name, "package.json"), "utf8")) as {
    scripts: { dev: string };
  };
  const [node, ...args] = manifest.scripts.dev.split(" ");
  expect(node).toBe("node");
  return args;
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

async function post(port: number, route: string, body: unknown): Promise<{ body: unknown; cookie: string; status: number }> {
  const response = await fetch(`http://127.0.0.1:${port}/otp/${route}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST"
  });
  return {
    body: await response.json(),
    cookie: response.headers.get("set-cookie") ?? "",
    status: response.status
  };
}
