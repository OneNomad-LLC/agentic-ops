// Runs the real server against the scripted model, to look at bots working in the app: DATA_DIR, PORT and PUBLIC_URL as usual.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startModel } from "../src/stand-in";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
const model = await startModel(async ({ system, last, said }) => {
  await pause(700);
  // A task that says "impossible" is never done, and one that says "twice" is sent back once.
  if (system.includes("You check whether a task has been done")) {
    const task = /<task>([\s\S]*?)<\/task>/.exec(last)?.[1] ?? "";
    if (task.includes("impossible")) return { text: '{"verdict":"blocked","reason":"It needs the password for the shop, which only you have."}' };
    const back = task.includes("twice") && (checks += 1) % 2 === 1;
    return { text: back ? '{"verdict":"continue","reason":"The tests were never run.","next":"Run them."}' : '{"verdict":"done","reason":"The output shows what was asked for."}' };
  }
  if (last.includes("not done yet")) {
    await pause(6000);
    return { text: "I ran them now, and they pass." };
  }
  // "use TOOL {json}" makes the bot call that tool and then say what it got.
  const [, tool, input] = /^use (\w+) (\{.*\})$/s.exec(last.trim()) ?? [];
  if (tool && input) return { tool, input: JSON.parse(input) };
  if (said.some((text) => text.startsWith("use "))) return { text: `Done. I got:\n\n${last.slice(0, 1500)}` };
  if (system.includes("You are a sub-chat.")) {
    const part = /page "(\w+)"/.exec(said[0] ?? "")?.[1] ?? "home";
    const steps = [
      { tool: "bash", input: { command: `mkdir -p site && echo '<h1>${part}</h1><a href="https://example.com">More</a>' > site/${part}.html && ls -la site`, description: `Writing the ${part} page` } },
      { tool: "browser", input: { action: "open", url: "https://example.com" } },
      { tool: "browser", input: { action: "click", ref: 1 } },
      { tool: "desktop", input: { action: "screenshot" } },
      { tool: "bash", input: { command: "sleep 6; node -v; whoami; cat site/*.html", description: "Checking the pages" } },
    ];
    const step = (said.length - 1) / 2;
    return steps[step] ?? { text: `The ${part} page is in \`/workspace/site/${part}.html\`. Last check:\n\n${last.slice(0, 400)}` };
  }
  if (last.startsWith("Report from")) return { text: "All three pages are written and open in a browser. They are in `/workspace/site`. I checked each one." };
  if (said.length === 1)
    return { tool: "start_subchats", input: { parts: ["home", "pricing", "about"].map((name) => ({ name: `${name[0]?.toUpperCase()}${name.slice(1)} page`, task: `Write the page "${name}" and check it in the browser.` })) } };
  return { text: "I've split this into three sub-chats, one per page. I'll check their work when they are done." };
});

const dataDir = process.env.DATA_DIR;
if (!dataDir) throw new Error("Set DATA_DIR to a scratch folder.");
mkdirSync(dataDir, { recursive: true });
const bin = join(dataDir, "claude-with-test-model");
// "auth status" and "get_usage" go to the real thing, which has no login here.
writeFileSync(bin, `#!/bin/sh\n[ -n "$ANTHROPIC_BASE_URL" ] || export ANTHROPIC_BASE_URL=${model.url} ANTHROPIC_API_KEY=test\nexec claude "$@"\n`);
console.log(`The scripted model is at ${model.url}`);
chmodSync(bin, 0o755);
process.env.CLAUDE_BIN = bin;
await import("../src/index");
