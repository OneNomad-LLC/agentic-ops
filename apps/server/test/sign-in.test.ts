import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startServer } from "./harness";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer(() => ({ text: "Fine." }));
});
after(() => server.close());

const backOf = (link: string) => new URL(new URL(link).searchParams.get("redirect_uri")!);

test("Claude sends the owner back to Claude Code by itself, and a code is there as a second way", async () => {
  const { beginSignIn } = await import("../src/claude");
  const { handOn } = await import("../src/callback");
  const signIn = beginSignIn();
  try {
    const codeLink = await signIn.codeLink;
    const link = (await signIn.link)!;
    assert.match(backOf(link).href, /^http:\/\/localhost:\d+\/callback$/);
    assert.match(codeLink, /^https:\/\/(claude\.ai|claude\.com|platform\.claude\.com)\//);
    assert.notEqual(codeLink, link);
    assert.equal((await fetch(backOf(link))).status, 400, "Claude Code listens there");
    assert.equal(await handOn(link, "code=made-up&state=wrong"), false, "someone else's approval is refused");
  } finally {
    signIn.child.kill();
  }
  assert.notEqual(await signIn.finished, null);
});

test("OpenAI sends the owner back to Codex by itself", async () => {
  const { createCodex } = await import("../src/codex");
  const { handOn } = await import("../src/callback");
  const codex = createCodex(server.ops, () => {});
  try {
    const { link } = await codex.signIn();
    assert.equal(new URL(link).hostname, "auth.openai.com");
    assert.match(backOf(link).href, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    assert.equal((await codex.account()).waiting, true);
    assert.equal(await handOn(link, "code=made-up&state=wrong"), false);
    codex.cancel();
    assert.deepEqual(await codex.account(), { signedIn: false, waiting: false, problem: undefined });
  } finally {
    codex.close();
  }
});

test("an approval is only ever handed to this machine", async () => {
  const { handOn } = await import("../src/callback");
  assert.equal(await handOn(`https://claude.ai/?redirect_uri=${encodeURIComponent("https://example.com/callback")}`, "code=x"), false);
  assert.equal(await handOn(`https://claude.ai/?redirect_uri=${encodeURIComponent("http://169.254.169.254/latest")}`, "code=x"), false);
});
