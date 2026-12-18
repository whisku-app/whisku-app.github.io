// Look files checked with the website's reader (assets/cat/lookfile.js), the same way as the app.
//   node tests/look-check.mjs <file>...                 prints what `Whisku --look-check <file>` prints (exit code too)
//   node tests/look-check.mjs --fixtures <folder>       every file in <folder>/expected.txt gives its listed result
//                                                       (the app repo's tests/looks)
//   node tests/look-check.mjs --app <Whisku> <file or folder>...
//                                                       the app's --look-check output and exit code, compared byte for byte

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { checkOutput, readLook, LIMITS } from "../assets/cat/lookfile.js";

// The file's check as the app runs it: only regular files are read, and one over the limit is refused unread.
function checkFile(path) {
  let st = null;
  try { st = statSync(path); } catch { /* can't read */ }
  if (st && st.isFile()) {
    if (st.size > LIMITS.fileBytes) return checkOutput(new Uint8Array(0), st.size);
    try { return checkOutput(readFileSync(path)); } catch { /* can't read */ }
  }
  return { text: "error [file] can't read the file\n", exitCode: 2 };
}

const looksIn = (paths) => paths.flatMap((p) => (statSync(p, { throwIfNoEntry: false })?.isDirectory()
  ? readdirSync(p).filter((f) => f.endsWith(".whiskulook")).sort().map((f) => join(p, f)) : [p]));

function fixtures(folder) {
  let failures = 0, count = 0;
  const listed = new Set();
  const codes = (problems, level) => [...new Set(problems.filter((p) => p.level === level).map((p) => p.code))].sort().join(",");
  for (const raw of readFileSync(join(folder, "expected.txt"), "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [file, kind, want] = line.split(/[ \t]+/);
    const expected = want === "-" ? "" : [...new Set(want.split(","))].sort().join(",");
    listed.add(file);
    count++;
    const { look, problems } = readLook(readFileSync(join(folder, file)));
    const errors = codes(problems, "error"), warnings = codes(problems, "warning");
    const ok = kind === "ok" ? look && !errors && !warnings
      : kind === "bad" ? !look && errors === expected
      : kind === "warn" ? look && !errors && warnings === expected : false;
    if (!ok) { failures++; console.log(`FAIL  ${file}: expected ${kind} ${want}, got errors [${errors}] warnings [${warnings}]`); }
  }
  for (const file of readdirSync(folder).sort()) {
    if (file.endsWith(".whiskulook") && !listed.has(file)) { failures++; console.log(`FAIL  ${file} isn't listed in expected.txt`); }
  }
  console.log(failures ? `${failures} FAILED` : `ALL PASS (${count} files)`);
  return failures ? 1 : 0;
}

function compareWithApp(app, paths) {
  const files = looksIn(paths);
  let diffs = 0;
  for (const file of files) {
    const run = spawnSync(app, ["--look-check", file]);
    const mine = checkFile(file);
    if (run.status === mine.exitCode && Buffer.from(mine.text, "utf8").equals(run.stdout) && !run.stderr.length) continue;
    diffs++;
    console.log(`DIFF  ${file}\n--- app (exit ${run.status})\n${run.stdout}${run.stderr}--- website (exit ${mine.exitCode})\n${mine.text}`);
  }
  console.log(diffs ? `${diffs} of ${files.length} files differ` : `all ${files.length} files identical`);
  return diffs ? 1 : 0;
}

const args = process.argv.slice(2);
if (args[0] === "--fixtures" && args.length === 2) process.exit(fixtures(args[1]));
if (args[0] === "--app" && args.length >= 3) process.exit(compareWithApp(args[1], args.slice(2)));
if (!args.length || args[0].startsWith("--")) {
  console.log("usage: node tests/look-check.mjs <file>... | --fixtures <folder> | --app <Whisku> <file or folder>...");
  process.exit(2);
}
let worst = 0;
for (const file of args) {
  const { text, exitCode } = checkFile(file);
  if (args.length > 1) process.stdout.write(`==> ${file} <==\n`);
  process.stdout.write(text);
  worst = Math.max(worst, exitCode);
}
process.exitCode = worst;
