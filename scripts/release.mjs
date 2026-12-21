// Makes a release here: pnpm release 0.2.0. It sets the version, commits and tags. Pushing the tag is what builds it.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const fail = (text) => {
  console.error(text);
  process.exit(1);
};

const version = process.argv[2] ?? "";
const files = ["package.json", "apps/desktop/package.json"];
if (!/^\d+\.\d+\.\d+$/.test(version)) fail("Give the new version, such as: pnpm release 0.2.0");
if (git("status", "--porcelain")) fail("Commit your changes first.");
if (git("tag", "--list", `v${version}`)) fail(`v${version} exists already.`);
for (const file of files) {
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/("version": ")[^"]+/, `$1${version}`));
}
if (git("status", "--porcelain")) git("commit", "--quiet", "--message", `release v${version}`, "--", ...files);
git("tag", `v${version}`);
console.log(`Made v${version}. To build it: git push origin HEAD v${version}\nThen publish the draft on GitHub's Releases page. Until you do, nobody is offered it.`);
