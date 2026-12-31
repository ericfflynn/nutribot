// The chat's list of what the app can do has to cover what's in the code: a
// new server action, chat tool or page fails here until lib/app-features.ts
// has it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { APP_FEATURES, NOT_FEATURES, featureLines } from "../lib/app-features";
import { TOOLS } from "../lib/brain";
import { APP_PROMPT } from "../lib/brain-app";

const actions = [...readFileSync("app/actions.ts", "utf8").matchAll(/^export async function (\w+)/gm)].map((match) => match[1]);
const pages = (readdirSync("app", { recursive: true }) as string[])
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map((file) => file.replace(/\/?page\.tsx$/, "") || "page");

for (const [kind, inCode] of Object.entries({ actions, tools: TOOLS, pages }) as ["actions" | "tools" | "pages", string[]][]) {
  test(`the chat's feature list covers every one of the app's ${kind}, and nothing that's gone`, () => {
    const listed = [...APP_FEATURES.flatMap((feature) => feature[kind] ?? []), ...NOT_FEATURES[kind]];
    assert.ok(inCode.length > 3);
    assert.deepEqual(inCode.filter((name) => !listed.includes(name)), [], `Missing ${kind}: add them to lib/app-features.ts`);
    assert.deepEqual(listed.filter((name) => !inCode.includes(name)), [], `No longer in the code: take these ${kind} out of lib/app-features.ts`);
  });
}

test("the chat sees the whole list in every conversation", () => {
  assert.ok(APP_PROMPT.includes(featureLines()));
});
