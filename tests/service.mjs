// Starts the Rust service (server/) for end-to-end tests, signed in through the mock providers.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMocks } from "./mock-providers.mjs";

export const BIN = process.env.XDCSTORE_BIN;

/** Start mocks and the service on `port`. `env` adds or overrides variables. */
export async function startService({ port, mockPorts, env = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-")) }) {
  const mocks = await startMocks(mockPorts);
  const base = `http://127.0.0.1:${port}`;
  const run = () => spawn(BIN, [], { stdio: "inherit", env: { ...process.env,
    XDCSTORE_FORGE: "local", XDCSTORE_LOCAL_DIR: path.join(dir, "forge"), XDCSTORE_DATA: path.join(dir, "data"),
    XDCSTORE_LISTEN: `127.0.0.1:${port}`, XDCSTORE_PUBLIC_URL: base, XDCSTORE_INSECURE_FEDIVERSE: "1",
    XDCSTORE_STAFF_PASSKEYS: "0", // passkeys.spec.mjs turns them on
    XDCSTORE_DELTACHAT_URL: mocks.loginbot, XDCSTORE_DELTACHAT_CLIENT_ID: "store", XDCSTORE_DELTACHAT_CLIENT_SECRET: "s3cret",
    ...env } });
  let proc = run();
  fs.mkdirSync(path.join(dir, "forge"), { recursive: true });
  const up = async () => {
    for (let i = 0; i < 80; i++) {
      if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };
  // like an update: a new process with the same data
  const restart = async () => {
    const gone = new Promise((r) => proc.once("exit", r));
    proc.kill();
    await gone;
    proc = run();
    if (!await up()) throw new Error("service did not start again");
  };
  if (await up()) return { base, dir, mocks, restart, stop: async () => { proc.kill(); await mocks.close(); } };
  proc.kill();
  await mocks.close();
  throw new Error("service did not start");
}

/** Sign in on the service's own pages as a Mastodon account (cookie session in `page`'s context). */
export async function signInMastodon(page, svc, who, next = "/") {
  await svc.mocks.asMastodon(who);
  await page.goto(`${svc.base}/login?next=${encodeURIComponent(next)}`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
}

/** The value our /login page puts into its forms (and into a cookie of `request`'s context), which every
 * login that returns to the service's own pages needs. `base` is the service ("" with a baseURL). */
export async function startHere(request, base = "") {
  const html = await (await request.get(`${base}/login`)).text();
  return html.match(/name="start" value="([0-9a-f]{64})"/)[1];
}

/** Serve the store (site/) on `port`, talking to the service at `service`. */
export async function startStore({ port, service, beta = "" }) {
  const proc = spawn("node", ["tests/serve.mjs"], { stdio: "ignore", env: { ...process.env, PORT: String(port), XDCSTORE_SERVICE: service, XDCSTORE_BETA: beta } });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return { base, stop: () => proc.kill() };
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error("store did not start");
}
