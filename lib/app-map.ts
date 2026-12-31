// The chat's way to look at itself and the app it's in (Dec 30, 2026): a map
// of every screen, its buttons and what they run, worked out from the code
// (scripts/app-map.ts), and the code itself to read. The owner asked for
// this instead of a written list of features: nothing here is kept by hand.
import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Turn } from "./brain";

export type AppPart = { name: string; file: string; line: number; note: string; controls: string[]; actions: string[] };
export type AppMap = {
  screens: { path: string; parts: string[] }[];
  parts: Record<string, AppPart>;
  actions: Record<string, string>;
  routes: { path: string; note: string; schedule: string | null }[];
};

export const INSPECT_TOOLS = ["get_app_map", "get_app_code"];

// The build saves the map beside the app. Locally it's worked out on each use,
// so it always matches the code on disk.
export async function readAppMap(root = process.cwd()): Promise<AppMap> {
  if (process.env.NODE_ENV === "production") return JSON.parse(readFileSync(join(root, "generated", "app-map.json"), "utf8"));
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", join("scripts", "app-map.ts")], { cwd: root, maxBuffer: 20_000_000, env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv });
  return JSON.parse(stdout);
}

const SCREEN_NAMES: Record<string, string> = { "/": "Today" };
const screenName = (path: string) => SCREEN_NAMES[path] ?? path.slice(1);

// The map as text: each part once, under the screens it's on.
export function describeMap(map: AppMap) {
  const on = new Map<string, string[]>();
  for (const screen of map.screens) for (const key of screen.parts) on.set(key, [...(on.get(key) ?? []), screenName(screen.path)]);
  const everywhere = map.screens.filter((screen) => screen.parts.length > 3).length;
  const groups = new Map<string, string[]>();
  for (const [key, screens] of on) {
    const part = map.parts[key];
    const where = screens.length >= Math.max(3, everywhere) ? "every screen" : screens.join(" and ");
    const runs = part.actions.map((action) => (map.actions[action] ? `${action} (${map.actions[action]})` : action));
    const line = [
      `- ${part.name} [${part.file}:${part.line}]${part.note ? `: ${part.note}` : ""}`,
      part.controls.length ? `  has ${part.controls.join(", ")}` : "",
      runs.length ? `  runs ${runs.join("; ")}` : ""
    ].filter(Boolean).join("\n");
    groups.set(where, [...(groups.get(where) ?? []), line]);
  }
  return [
    ...[...groups].map(([where, lines]) => `## On ${where}\n${lines.join("\n")}`),
    `## Runs on the server\n${map.routes.map((route) => `- ${route.path}${route.schedule ? ` (scheduled ${route.schedule})` : ""}${route.note ? `: ${route.note}` : ""}`).join("\n")}`
  ].join("\n\n");
}

// Only the app's own source: these folders, these extensions, listed from
// disk. A path that isn't in this list is never opened, so config, keys and
// data are out of reach whatever is asked for.
const CODE_DIRS = ["app", "lib"];
export function codeFiles(root = process.cwd()) {
  return CODE_DIRS.flatMap((dir) => (readdirSync(join(root, dir), { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file)).map((file) => `${dir}/${file}`));
}

const MAX_LINES = 220;
const MAX_CHARS = 14_000;
const MAX_FILES = 8;
const HITS_PER_FILE = 5;

export function readCode(file: string, fromLine = 1, root = process.cwd()) {
  if (!codeFiles(root).includes(file)) return null;
  const lines = readFileSync(join(root, file), "utf8").split("\n");
  const start = Math.max(1, fromLine);
  const body = lines.slice(start - 1, start - 1 + MAX_LINES).map((line, index) => `${start + index}: ${line}`).join("\n").slice(0, MAX_CHARS);
  return `${file}, ${lines.length} lines\n${body}`;
}

// Files by how many of the words they have, then how often; a word that's
// nowhere doesn't empty the results.
export function searchCode(search: string, root = process.cwd()) {
  const words = [...new Set(search.toLowerCase().split(/[^a-z0-9_]+/).filter((word) => word.length > 2))];
  if (!words.length) return [];
  return codeFiles(root)
    .map((file) => {
      const text = readFileSync(join(root, file), "utf8");
      const lower = text.toLowerCase();
      const counts = words.map((word) => lower.split(word).length - 1);
      const lines = text
        .split("\n")
        .map((line, index) => ({ at: index + 1, line: line.trim(), hits: words.filter((word) => line.toLowerCase().includes(word)).length }))
        .filter((line) => line.hits)
        .sort((a, b) => b.hits - a.hits || a.at - b.at)
        .slice(0, HITS_PER_FILE)
        .sort((a, b) => a.at - b.at);
      return { file, found: counts.filter(Boolean).length, inName: words.filter((word) => file.toLowerCase().includes(word)).length, total: counts.reduce((sum, count) => sum + Math.min(count, 10), 0), lines };
    })
    .filter((item) => item.found)
    .sort((a, b) => b.found - a.found || b.inName - a.inName || b.total - a.total)
    .slice(0, MAX_FILES);
}

// Whether the app was inspected: this turn, or in a reply whose lookups are
// still in context in full.
export type Inspected = { done: boolean };
export const inspectedInHistory = (history: readonly Turn[]): boolean =>
  history.some((turn) => turn.fullLookups && (turn.lookups ?? []).some((lookup) => INSPECT_TOOLS.includes(lookup.tool)));

// A reply that says something can't be done or isn't there. Said without
// inspecting, it goes back to be checked (lib/brain.ts). About 3% of past
// replies match.
const NO = "(?:can't|can’t|cannot)";
const LACKS = "(?:way|button|option|setting|screen|tool|feature|place)";
const DENIALS = [
  `\\bI (?:still )?${NO} (?!tell|say|know|promise|be sure|blame|speak|think|imagine|remember|wait|help but|stress)`,
  `\\bI (?:don't|don’t|do not) have (?:a|an|any) (?:tool|way|option|access)`,
  `\\bI have no (?:tool|way|access)`,
  `\\b(?:the|this) app (?:itself )?(?:${NO}|doesn't|doesn’t|does not|won't|won’t|has no|isn't|isn’t)`,
  `\\b(?:there's|there’s|there is) (?:no|not an?|not any) (?:[\\w-]+ ){0,3}${LACKS}`,
  `\\bthere (?:isn't|isn’t) (?:an?|any) (?:[\\w-]+ ){0,3}${LACKS}`,
  `\\b(?:not|isn't|isn’t) (?:possible|supported|something (?:I|the app))`,
  `\\byou ${NO} (?:[\\w-]+ ){0,6}(?:from|in|through) (?:the |this )?(?:chat|app)`
];
export const saysNo = (reply: string) => new RegExp(DENIALS.join("|"), "i").test(reply);

export const CHECK_FIRST =
  "That reply says something can't be done or isn't there, and you haven't looked. It has not been sent. Call get_app_map, and get_app_code if the map doesn't settle it, then write the whole reply again from what you find. If the no had nothing to do with what you or the app can do, send the same reply again without looking.";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

export function inspectTools(inspected: Inspected, abilities: () => { name: string; description: string }[]) {
  return [
    tool(
      "get_app_map",
      "Look at what you and the app can do, worked out from the app's own code: every screen with its buttons, fields and what they do, what runs on its own, and your tools. Read it before you say whether something is possible, where something is, or that it's missing.",
      {},
      async () => {
        const map = describeMap(await readAppMap());
        inspected.done = true;
        const own = abilities().map((item) => `- ${item.name}: ${item.description.split(/(?<=\.)\s/)[0]}`).join("\n");
        return text(`${map}\n\n## You can, from chat\n${own}\nAnything on a screen that none of these covers is theirs to tap. Parts of the app with no button (a calculation, a gesture) may not show here: check get_app_code.`);
      },
      { annotations: { readOnlyHint: true } }
    ),
    tool(
      "get_app_code",
      "Read the app's own source, read-only: how something is worked out, or whether something with no button exists. search returns the best files and lines for a few words (\"zone minutes untracked\"); file (from the map or a search) returns its code, from from_line.",
      { search: z.string().optional(), file: z.string().optional(), from_line: z.number().int().positive().optional() },
      async (args) => {
        if (args.file) {
          const code = readCode(args.file, args.from_line);
          return code ? (inspected.done = true, text(code)) : { ...text(`No source file ${args.file}. Use a path from the map or a search.`), isError: true };
        }
        const found = searchCode(args.search ?? "");
        if (args.search) inspected.done = true;
        return text(found.length ? found.map((item) => `${item.file}\n${item.lines.map((line) => `  ${line.at}: ${line.line.slice(0, 200)}`).join("\n")}`).join("\n") : `Nothing in the app's code matches "${args.search ?? ""}".`);
      },
      { annotations: { readOnlyHint: true } }
    )
  ];
}
