// Works out what the app can do from its own code: every screen, the parts on
// it, their buttons and fields, and what those run (lib/app-map.ts reads it
// for the chat). Nothing here is written by hand, so it can't fall behind.
//   npm run app:map            print it
//   tsx scripts/app-map.ts --write   save generated/app-map.json (before every build)
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { AppMap, AppPart } from "../lib/app-map";

const MAX_NOTE = 420;

// A comment block as one line, cut at a sentence.
function plain(comment: string) {
  const text = comment
    .replace(/^\s*(\/\/|\/\*\*?|\*\/|\*)\s?/gm, "")
    .replace(/\*\/\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= MAX_NOTE) return text;
  const cut = text.slice(0, MAX_NOTE);
  return cut.slice(0, Math.max(cut.lastIndexOf(". ") + 1, 0)) || `${cut}…`;
}

function noteAbove(source: ts.SourceFile, node: ts.Node) {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  // Only the block touching the declaration; an earlier one is about something else.
  const blocks: string[] = [];
  let next = node.getStart(source);
  for (const range of [...ranges].reverse()) {
    if (/\n\s*\n/.test(source.text.slice(range.end, next))) break;
    blocks.unshift(source.text.slice(range.pos, range.end));
    next = range.pos;
  }
  return plain(blocks.join("\n"));
}

// The comment on the constants and types just above a component, when it has
// none of its own: that's where some describe what follows.
function noteNearby(source: ts.SourceFile, node: ts.Node) {
  const at = source.statements.indexOf(node as ts.Statement);
  const notes: string[] = [];
  for (let index = at - 1; index >= 0; index--) {
    const before = source.statements[index];
    if (!ts.isVariableStatement(before) && !ts.isTypeAliasDeclaration(before)) break;
    const note = noteAbove(source, before);
    if (note) notes.unshift(note);
  }
  return plain(notes.join(" "));
}

type Declared = AppPart & { uses: Set<string>; isPage: boolean };

export function buildAppMap(root = process.cwd()): AppMap {
  const appDir = join(root, "app");
  const files = (readdirSync(appDir, { recursive: true }) as string[]).filter((file) => file.endsWith(".tsx")).map((file) => join("app", file));
  const resolve = (from: string, spec: string) => {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
    const base = spec.startsWith("@/") ? spec.slice(2) : join(dirname(from), spec);
    return [`${base}.tsx`, `${base}.ts`].find((file) => existsSync(join(root, file))) ?? null;
  };
  const parse = (file: string) =>
    ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

  // What each server action does, from the comment above it.
  const actionNotes = new Map<string, string>();
  const actionsFile = parse("app/actions.ts");
  actionsFile.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)) {
      actionNotes.set(node.name.text, noteAbove(actionsFile, node));
    }
  });

  const parts = new Map<string, Declared>();
  for (const file of files) {
    const source = parse(file);
    const imported = new Map<string, string>();
    const declared = new Map<string, ts.Node>();
    source.forEachChild((node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = resolve(file, node.moduleSpecifier.text);
        const names = node.importClause?.namedBindings;
        if (target && names && ts.isNamedImports(names)) {
          for (const item of names.elements) imported.set(item.name.text, `${target}#${(item.propertyName ?? item.name).text}`);
        }
      }
      if (ts.isFunctionDeclaration(node) && node.name) declared.set(node.name.text, node);
      if (ts.isVariableStatement(node)) {
        for (const item of node.declarationList.declarations) {
          if (ts.isIdentifier(item.name) && item.initializer && ts.isArrowFunction(item.initializer)) declared.set(item.name.text, node);
        }
      }
    });
    const header = source.statements[0] ? plain((ts.getLeadingCommentRanges(source.text, 0) ?? []).map((range) => source.text.slice(range.pos, range.end)).join("\n")) : "";
    // A "use client" line can sit above the file's comment.
    const first = source.statements.find((node) => !ts.isExpressionStatement(node));
    const fileNote = header || (first ? noteAbove(source, first) : "");

    for (const [name, node] of declared) {
      const part: Declared = {
        name,
        file,
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        note: (first !== node && noteAbove(source, node)) || noteNearby(source, node) || (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ? fileNote : ""),
        controls: [],
        actions: [],
        uses: new Set(),
        isPage: /(^|\/)page\.tsx$/.test(file) && Boolean(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword))
      };
      const words = (from: ts.Node) => {
        const found: string[] = [];
        const visit = (child: ts.Node) => {
          if (ts.isJsxText(child) && child.text.trim()) found.push(child.text.replace(/\s+/g, " ").trim());
          else if (ts.isStringLiteral(child) && ts.isConditionalExpression(child.parent) && child !== child.parent.condition && child.text.trim() && !withinAttribute(child, from)) found.push(child.text);
          child.forEachChild(visit);
        };
        visit(from);
        return [...new Set(found)].join(" / ");
      };
      const visit = (child: ts.Node) => {
        if (ts.isIdentifier(child)) {
          const target = imported.get(child.text) ?? (declared.has(child.text) && child.text !== name ? `${file}#${child.text}` : null);
          if (target?.startsWith("app/actions.ts#")) {
            const action = child.text;
            if (!part.actions.includes(action)) part.actions.push(action);
          } else if (target) part.uses.add(target);
        }
        const opening = ts.isJsxElement(child) ? child.openingElement : ts.isJsxSelfClosingElement(child) ? child : null;
        const tag = opening?.tagName.getText(source);
        if (opening && tag && /^(button|summary|a|Link|input|select|textarea|label)$/.test(tag)) {
          const attribute = (key: string) => {
            const found = opening.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(source) === key);
            const value = found && ts.isJsxAttribute(found) ? found.initializer : null;
            return value && ts.isStringLiteral(value) ? value.text : null;
          };
          const label = attribute("aria-label") ?? ((ts.isJsxElement(child) ? words(child) : "") || attribute("placeholder"));
          if (label && attribute("type") !== "hidden") {
            const control = `${tag === "button" ? "" : tag === "a" || tag === "Link" ? "link " : tag === "summary" ? "opens " : "field "}"${label}"`;
            if (!part.controls.includes(control)) part.controls.push(control);
          }
        }
        child.forEachChild(visit);
      };
      node.forEachChild(visit);
      parts.set(`${file}#${name}`, part);
    }
  }

  const screens = [...parts.values()]
    .filter((part) => part.isPage)
    .map((page) => {
      const seen = new Set<string>();
      const queue = [`${page.file}#${page.name}`];
      while (queue.length) {
        const key = queue.shift()!;
        if (seen.has(key) || !parts.has(key)) continue;
        seen.add(key);
        queue.push(...parts.get(key)!.uses);
      }
      return { path: `/${relative("app", dirname(page.file))}`, parts: [...seen].filter((key) => parts.get(key)!.isPage || parts.get(key)!.controls.length || parts.get(key)!.actions.length) };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  // What runs without them: the API routes, and the schedule.
  const routes = (readdirSync(join(root, "app/api"), { recursive: true }) as string[])
    .filter((file) => file.endsWith("route.ts"))
    .map((file) => {
      const source = parse(join("app/api", file));
      const handlers = source.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && /^(GET|POST)$/.test(node.name?.text ?? ""));
      return { path: `/api/${dirname(file)}`, note: handlers.map((node) => noteAbove(source, node)).filter(Boolean).join(" ") };
    });
  const { crons = [] } = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as { crons?: { path: string; schedule: string }[] };
  const jobs = [...new Set(crons.map((cron) => cron.path.split("?")[0]))].map((path) => {
    const times = crons.filter((cron) => cron.path.split("?")[0] === path);
    return { path, note: times.length > 8 ? `${times.length} times a day` : `daily at ${times.map((cron) => cron.schedule.split(" ").slice(0, 2).reverse().map((n) => n.padStart(2, "0")).join(":")).join(", ")} UTC` };
  });

  const used = new Set(screens.flatMap((screen) => screen.parts));
  return {
    screens,
    parts: Object.fromEntries([...used].map((key) => { const { uses: _uses, isPage: _isPage, ...part } = parts.get(key)!; return [key, part]; })),
    actions: Object.fromEntries(actionNotes),
    routes: routes.map((route) => ({ ...route, schedule: jobs.find((job) => job.path === route.path)?.note ?? null }))
  };
}

// Text inside an attribute (a class name picked by a condition) isn't shown.
function withinAttribute(node: ts.Node, top: ts.Node) {
  for (let at = node.parent; at && at !== top; at = at.parent) if (ts.isJsxAttribute(at)) return true;
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const json = JSON.stringify(buildAppMap());
  if (process.argv.includes("--write")) {
    mkdirSync("generated", { recursive: true });
    writeFileSync("generated/app-map.json", json);
    console.log(`App map: ${JSON.parse(json).screens.length} screens, ${(json.length / 1024).toFixed(0)} KB`);
  } else process.stdout.write(json);
}
