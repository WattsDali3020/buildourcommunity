/**
 * N17-6: a mail server that never answers must not hang sendEmail. Local sockets only.
 *   npx tsx --test server/smtpTimeout.test.ts
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import net from "net";
import type { AddressInfo } from "net";

const socks: net.Socket[] = [];
// "silent" accepts and says nothing; "greets" sends the greeting, then goes quiet.
let mode: "silent" | "greets" = "silent";
const srv = net.createServer((s) => { socks.push(s); if (mode === "greets") s.write("220 hello\r\n"); s.on("error", () => {}); });
await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = String((srv.address() as AddressInfo).port);
process.env.SMTP_USER = "u@example.invalid";
process.env.SMTP_PASS = "x";
process.env.SMTP_TIMEOUT_MS = "500";
const { sendEmail } = await import("./services/email");

after(() => { socks.forEach((s) => s.destroy()); srv.close(); });

for (const m of ["silent", "greets"] as const) {
  test(`sendEmail gives up on a mail server that is ${m}`, async () => {
    mode = m;
    const t0 = Date.now();
    const ok = await sendEmail({ to: "a@example.invalid", subject: "s", html: "<p>x</p>" });
    const ms = Date.now() - t0;
    assert.equal(ok, false);
    assert.ok(ms < 4000, `took ${ms}ms`);
  });
}
