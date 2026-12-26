import { after, describe } from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const files = process.argv.slice(2);
let finished = false;
const fail = (reason: string) => {
  console.error(reason);
  process.exitCode = 1;
};
process.on("exit", () => {
  if (!finished) fail("the process ended before the tests did");
});
if (files.length === 0) throw new Error("no test file");
for (const file of files)
  await describe(file, async () => {
    await import(pathToFileURL(resolve(file)).href);
  });
after(() => {
  finished = true;
  setTimeout(() => {
    fail("the tests ended and left something open");
    process.exit();
  }, 2000).unref();
});
