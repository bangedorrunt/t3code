// Generates the Blood shared-package fixtures from the real TypeScript implementation.
// Run from anywhere:
//
//   node blood/packages/shared/fixtures/generate.mts
//
// Requires the t3code workspace install (`corepack pnpm install --filter @t3tools/shared...`).
// The script is deterministic: every case comes from a fixed input list and the TS oracle.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as PathMod from "../../../../packages/shared/src/path.ts";
import * as StringMod from "../../../../packages/shared/src/String.ts";
import * as ArrayMod from "../../../../packages/shared/src/Array.ts";
import * as StructMod from "../../../../packages/shared/src/Struct.ts";
import * as SchemaJson from "../../../../packages/shared/src/schemaJson.ts";
import * as GitMod from "../../../../packages/shared/src/git.ts";
import * as TerminalMod from "../../../../packages/shared/src/terminalOutput.ts";
import * as FeatureFlags from "../../../../packages/shared/src/FeatureFlags.ts";
import * as SemverMod from "../../../../packages/shared/src/semver.ts";
import { formatBytes } from "../../../../packages/shared/src/formatBytes.ts";
import * as PinOrderKey from "../../../../packages/shared/src/pinOrderKey.ts";
import * as DiffCutLines from "../../../../packages/shared/src/diffCutLines.ts";
import * as CliArgs from "../../../../packages/shared/src/cliArgs.ts";
import { scriptNumber } from "../../../../packages/shared/src/scriptNumber.ts";
import * as MarkdownFrontmatter from "../../../../packages/shared/src/markdownFrontmatter.ts";
import * as MarkdownTaskEdits from "../../../../packages/shared/src/markdownTaskEdits.ts";
import * as MarkdownGithubAlerts from "../../../../packages/shared/src/markdownGithubAlerts.ts";
import * as MarkdownRanges from "../../../../packages/shared/src/markdownRanges.ts";
import * as MarkdownStreamBlocks from "../../../../packages/shared/src/markdownStreamBlocks.ts";
import * as MarkdownHast from "../../../../packages/shared/src/markdownHast.ts";
import * as MarkdownLinks from "../../../../packages/shared/src/markdownLinks.ts";
import * as FileLinks from "../../../../packages/shared/src/fileLinks.ts";
import * as HtmlRender from "../../../../packages/shared/src/htmlRender.ts";

const here = dirname(fileURLToPath(import.meta.url));

function writeJson(name: string, data: unknown) {
  writeFileSync(join(here, name), JSON.stringify(data, null, 2) + "\n");
}

interface Case {
  fn: string;
  args: unknown[];
  expected: unknown;
}

const C = (fn: string, args: unknown[], expected: unknown): Case => ({ fn, args, expected });
const J = (value: unknown) => JSON.parse(JSON.stringify(value ?? null));

// ---------------------------------------------------------------------------
// path.json
// ---------------------------------------------------------------------------

const PATH_STRINGS = [
  "",
  "/",
  "\\",
  "C:",
  "C:/",
  "C:\\",
  "c:/Users/me/Repo/",
  "C:\\Users\\me\\Repo\\",
  "c:foo",
  "\\\\server\\share\\dir",
  "//server/share/dir/",
  "/\\\\host/share/team",
  "\\\\wsl.localhost\\Ubuntu\\home\\me",
  "\\\\wsl$\\Ubuntu\\home",
  "//wsl.localhost/Ubuntu/home",
  "\\\\?\\UNC\\server\\share",
  "/home/me/project",
  "/tmp/x/",
  "./rel",
  "../up",
  ".\\winrel",
  "..\\winup",
  "~",
  "~/project",
  "~\\project",
  " /spaced ",
  "/a/b/c.txt",
  "/a/b/c.txt/",
  "C:\\a\\b\\file.md",
  "\\\\\\\\",
  "//",
  "///",
  "relative/path/file.ts",
  "file:///C:/x",
  "/C:/x",
  "/c:/x/y",
  "\\\\server\\share",
  "\\\\.\\pipe\\x",
  "con",
  "CON",
  "LPT1",
  "console",
];

const pathCases: Case[] = [];
for (const s of PATH_STRINGS) {
  pathCases.push(C("isWindowsDrivePath", [s], PathMod.isWindowsDrivePath(s)));
  pathCases.push(C("gitBashPathToWindows", [s], PathMod.gitBashPathToWindows(s)));
  pathCases.push(C("isUncPath", [s], PathMod.isUncPath(s)));
  pathCases.push(C("isNetworkPath", [s], PathMod.isNetworkPath(s)));
  pathCases.push(C("isWslSharePath", [s], PathMod.isWslSharePath(s)));
  pathCases.push(C("isWindowsAbsolutePath", [s], PathMod.isWindowsAbsolutePath(s)));
  pathCases.push(C("isExplicitRelativePath", [s], PathMod.isExplicitRelativePath(s)));
  pathCases.push(C("trimTrailingPathSeparators", [s], PathMod.trimTrailingPathSeparators(s)));
  pathCases.push(
    C("normalizeProjectPathForDispatch", [s], PathMod.normalizeProjectPathForDispatch(s)),
  );
  pathCases.push(
    C("normalizeProjectPathForComparison", [s], PathMod.normalizeProjectPathForComparison(s)),
  );
  pathCases.push(C("normalizeFileMetadataPath", [s], PathMod.normalizeFileMetadataPath(s)));
  pathCases.push(C("stripSlashPrefixedWindowsDrive", [s], PathMod.stripSlashPrefixedWindowsDrive(s)));
  pathCases.push(C("isPosixAbsolutePath", [s], PathMod.isPosixAbsolutePath(s)));
  pathCases.push(C("fileBasename", [s], PathMod.fileBasename(s)));
  pathCases.push(C("fileDisplayName", [s], PathMod.fileDisplayName(s)));
  pathCases.push(C("isAbsolutePath", [s], PathMod.isAbsolutePath(s)));
  pathCases.push(C("isHostPath", [s], PathMod.isHostPath(s)));
}

for (const s of [
  "Pinball Stats",
  "  Café & Crème!  ",
  "Đặt tên dự án",
  "Straßenbahn GROẞ",
  "Łódź sklep",
  "Øl på Þingvellir ı",
  "Aŉa",
  "Dad's Don’t Panic",
  "../../etc",
  "🎱🎱",
  "a".repeat(63) + " b",
  "Con",
  "LPT1",
  "console",
  "ﬁ ligature",
  "ＡＢＣ fullwidth",
  "한국어 이름",
  "日本語プロジェクト",
  "tìm kiếm",
  "İstanbul",
  "ΑΘΗΝΑ",
  "Ǆ ǅ ǆ",
  "ŉ",
  "Ŀ",
  "ẞ",
  "x".repeat(100),
  "a--b__c..d",
  "___",
  "  ---  ",
]) {
  pathCases.push(C("newProjectFolderName", [s], PathMod.newProjectFolderName(s)));
  pathCases.push(C("foldLatinDiacritics", [s], PathMod.foldLatinDiacritics(s)));
  pathCases.push(C("foldLatinLowercase", [s], PathMod.foldLatinLowercase(s)));
  pathCases.push(C("foldSearchText", [s], PathMod.foldSearchText(s)));
}

for (const [root, target] of [
  ["/repo", "/repo"],
  ["/repo", "/repo/a"],
  ["/repo", "/repo-two/a"],
  ["/repo/", "/repo/a"],
  ["C:\\Repo", "c:/repo/src"],
  ["C:\\Repo", "c:/repo-two/src"],
  ["\\\\server\\share\\repo", "\\\\SERVER\\share\\repo\\src"],
  ["C:", "C:"],
  ["C:", "C:/"],
  ["/repo", "/REPO/a"],
  ["", ""],
  ["", "/a"],
]) {
  pathCases.push(C("isSameOrInsideProjectPath", [root, target], PathMod.isSameOrInsideProjectPath(root, target)));
}

for (const [p, root] of [
  ["/Repo/Project/src/main.ts", "/repo/project"],
  ["C:/USERS/mike/t3code/main.ts", "c:/users/MIKE/t3code"],
  ["/repo/project-two/a.ts", "/repo/project"],
  ["/repo/project/../other/notes.md", "/repo/project"],
  ["C:\\repo\\project\\src\\..\\..\\notes.md", "C:\\repo\\project"],
  ["/repo/project/docs/a/../b.md", "/repo/project"],
  ["/repo/a/b.txt", "/repo"],
  ["C:\\Repo\\src\\main.ts", "c:/repo/"],
  ["\\\\SERVER\\Share\\Repo\\src\\main.ts", "\\\\server\\share\\repo"],
  ["/repo", "/repo"],
  ["/repo/", "/repo"],
  ["/repo/a", null],
  ["/repo/a", undefined],
  ["C:\\repo\\a", "/repo"],
  ["/repo/a", ""],
] as Array<[string, string | null | undefined]>) {
  pathCases.push(C("workspaceRelativeFilePath", [p, root ?? null], PathMod.workspaceRelativeFilePath(p, root)));
}

for (const [previous, next] of [
  ["", "'/Users/me/Monarch Money'"],
  ["", "/Users/me/Bob\\'s\\ Stuff"],
  ["", "/work/Acme\\,\\ Inc"],
  ["", "///work/Acme\\,Inc"],
  ["", "/\\,work/repo"],
  ["", '"C:\\Users\\me\\My Code"'],
  ["~/", "~/'/Users/me/My Code'"],
  ["/Users/me", "/Users/me/"],
  ["/Users/me/", "/Users/me"],
  ["", "//host\\share\\team\\,notes"],
  ["", "/\\host/share/team\\,notes/repo"],
  ["", "C:\\Users\\me\\code"],
  ["/Users/me", "/Users/me/My Code"],
  ["search text ", "'/Users/me/Path'"],
  ["", '"a b\\"c"'],
  ["", '"/a/b"'],
  ["", "'/a/b' extra"],
  ["/tmp", "/tmp/a\\ b"],
  ["/tmp/", "/tmp/a\\,b"],
  ["/", "\\,x"],
  ["", "/\\,x"],
  ["", "//host/share\\,x"],
  ["", "/tmp/\\$HOME"],
  ["", "~/\\$x"],
  ["", "'~/quoted'"],
  ["", '"/Users/me/My Code"'],
  ["", "'/Users/me/My\\'s Code'"],
]) {
  pathCases.push(C("resolvePastedPath", [previous, next], PathMod.resolvePastedPath(previous, next)));
}

for (const [p, root] of [
  ["report:123", "/workspace"],
  ["src/file", "C:\\Workspace\\"],
  ["/abs/file", "/workspace"],
  ["~/home/file", "/workspace"],
  ["~\\win", "C:\\Workspace"],
  ["rel/file", "/workspace/"],
  ["rel/file", "C:\\Workspace\\"],
  ["../up", "/workspace"],
  ["", "/workspace"],
  ["a/b", "/"],
]) {
  pathCases.push(C("resolveWorkspaceFilePath", [p, root], PathMod.resolveWorkspaceFilePath(p, root)));
}

writeJson("path.json", { module: "path", cases: pathCases });

// ---------------------------------------------------------------------------
// string.json
// ---------------------------------------------------------------------------

const STRING_INPUTS = [
  "",
  "hello world",
  "  hello world  ",
  "👍👍👍",
  "👍👍👍👍",
  "abcdefghijklmnopqrstuvwxyz",
  "café au lait",
  "e\u0301cole",
  "한글 테스트",
  "日本語のテキストです",
  "👨‍👩‍👧‍👦 family",
  "🇦🇺🇳🇿 flags",
  "1️⃣ keycap",
  "🏳️‍🌈 rainbow",
  "ก่่ำ test",
  "ນຳ test",
  "क्\u200dष conjunct",
  "සිංහල",
  "a\r\nb",
  "a\tb\nc",
  "\u00a0nbsp\u2003em\u2028line\u2029para\u3000ideographic\ufeffbom",
  "x".repeat(100),
  "  trimmed  end   ",
  "αβγδε",
  "ᬅᬓ᭄ᬱᬭ",
];

const stringCases: Case[] = [];
for (const s of STRING_INPUTS) {
  for (const max of [-1, 0, 1, 2, 3, 5, 8, 10, 50, 200]) {
    stringCases.push(C("truncate", [s, max], StringMod.truncate(s, max)));
  }
  stringCases.push(C("truncate", [s], StringMod.truncate(s)));
  for (const max of [0, 1, 2, 3, 5, 10]) {
    stringCases.push(C("sliceCodeUnits", [s, max], StringMod.sliceCodeUnits(s, max)));
    stringCases.push(C("trimToCodeUnits", [s, max], StringMod.trimToCodeUnits(s, max)));
  }
  for (const next of ["", "a", " ", "\n", "🇦", "😀", "e\u0301"]) {
    stringCases.push(C("trimCutPrefix", [s, next], StringMod.trimCutPrefix(s, next)));
  }
  stringCases.push(C("normalizeThreadSearchQuery", [s], StringMod.normalizeThreadSearchQuery(s)));
}

const scalarList = (s: string) => [...s];
for (const s of ["👍👍👍", "a\u0301bc", "한글", "👨‍👩‍👧‍👦", "🇦🇺🇳", "a\r\nb", "क्\u200dष", "x".repeat(60)]) {
  const chars = scalarList(s);
  for (let end = 0; end <= Math.min(chars.length, 12); end += 1) {
    stringCases.push(C("graphemeCutIndex", [chars, end], StringMod.graphemeCutIndex(chars, end)));
  }
}
writeJson("string.json", { module: "string", cases: stringCases });

// ---------------------------------------------------------------------------
// array_struct.json
// ---------------------------------------------------------------------------

const arrayStructCases: Case[] = [];
for (const values of [
  [] as number[],
  [3, 1, 2],
  [10, 9, 100, 1],
  [-1, -10, 0, 2.5],
  [1, 1, 1],
]) {
  arrayStructCases.push(C("copySortedNumbers", [values], ArrayMod.copySorted(values, (a, b) => a - b)));
  arrayStructCases.push(C("copySortedNumbersDefault", [values], ArrayMod.copySorted(values)));
}
for (const values of [
  [] as string[],
  ["b", "a", "c"],
  ["B", "a", "A", "b"],
  ["ä", "a", "z", "é"],
  ["😀", "中", "a", "\ufffd"],
]) {
  arrayStructCases.push(C("copySortedStrings", [values], ArrayMod.copySorted(values)));
}

for (const [current, patch] of [
  [{}, {}],
  [{ a: 1 }, { a: 2 }],
  [{ a: 1, b: 2 }, { b: 3 }],
  [{ a: 1 }, { b: 2 }],
  [{ a: { x: 1, y: 2 } }, { a: { y: 3, z: 4 } }],
  [{ a: { x: 1 } }, { a: 2 }],
  [{ a: 2 }, { a: { x: 1 } }],
  [{ a: [1, 2] }, { a: [3] }],
  [{ a: [1, 2] }, { a: { 0: 9 } }],
  [{ a: { 0: 1 } }, { a: [9] }],
  [{ a: null }, { a: { x: 1 } }],
  [{ a: { x: 1 } }, { a: null }],
  [[1, 2] as unknown as Record<string, unknown>, { a: 1 }],
  [{ a: 1 }, [1, 2] as unknown as Record<string, unknown>],
  [{ a: { b: { c: 1, d: 2 } } }, { a: { b: { d: 3 } } }],
  [{ a: 1 }, {}],
  [{ a: { x: 1 } }, { a: {} }],
]) {
  arrayStructCases.push(C("deepMerge", [current, patch], StructMod.deepMerge(current as any, patch as any)));
}
writeJson("array_struct.json", { module: "array_struct", cases: arrayStructCases });

// ---------------------------------------------------------------------------
// schema_json.json
// ---------------------------------------------------------------------------

const decodeLenient = Schema.decodeUnknownSync(SchemaJson.fromLenientJson(Schema.Unknown));
const lenientResult = (input: string) => {
  try {
    return { ok: true, value: J(decodeLenient(input)) };
  } catch {
    return { ok: false };
  }
};

const schemaJsonCases: Case[] = [];
for (const input of [
  "{\n  // Comments are valid in settings files.\n  \"enabled\": /* See \"https://example.com/config\" // still in the block */ true,\n  \"values\": [1, 2,],\n}",
  '{"enabled": true, "values": [1, 2,]}',
  '"1/* https://example.com */2"',
  '{"note":"a,]"}',
  '{"list":["x,}"]}',
  '{"values":[1, 2,],}',
  "\uFEFF{\"a\":1}",
  "// leading\n{\"a\":1}",
  "{\"a\":1} // trailing",
  "{\"a\":/* block */1}",
  "{\"a\":1,,}",
  "{,\"a\":1}",
  "[1,2,]",
  "[,]",
  "{\"a\":1}",
  "",
  "nope",
  "{\"a\":\"\\\"\"}",
  "{\"a\":\"// not a comment\"}",
  "{\"a\":\"/* not */\"}",
  "{\"a\":\"x\\\"y, }\"}",
  "{\"a\":\"\\\\\"}",
  "{ \"a\" : 1 /* c */ , \"b\" : [ true , false , null ] , }",
  "{\n\"a\": 1, // c\r\n\"b\": 2,\r\n}",
]) {
  schemaJsonCases.push(C("decodeLenient", [input], lenientResult(input)));
}

for (const raw of [
  'Sure, here is the JSON:\n```json\n{\n  "subject": "Update README",\n  "body": ""\n}\n```\nDone.',
  'Here is the JSON for {subject}:\n{"subject":"fix(web): ok","body":""}',
  'Use the "{key}" placeholder, then {"subject":"x"}',
  'Use the "{" placeholder, then {"subject":"x"}',
  'Use the "{" placeholder, then {"subject":"x","body":"}"}',
  'Wrap with "{" then {"subject":"x","body":"a \\"b\\" c"}',
  'The 5" screen: {"subject":"x","body":"{}"}',
  'The options object stays {}.\n{"subject":"fix(web): ok","body":""}',
  "loaded nvm {default}\n{oops} {",
  'prefix {"message":"literal } brace","nested":{"ok":true}} suffix',
  "no braces here",
  "{}",
  "{ }",
  "{ invalid } {\"a\":1}",
  "{\"a\":1}{\"b\":2}",
  "{ // comment\n \"a\": 1, }",
  "text {\"a\":[1,2,3],\"b\":{\"c\":null}} tail }",
  "",
  "   ",
  "{",
  "}",
]) {
  schemaJsonCases.push(C("extractJsonObject", [raw], SchemaJson.extractJsonObject(raw)));
}
writeJson("schema_json.json", { module: "schema_json", cases: schemaJsonCases });

// ---------------------------------------------------------------------------
// git.json
// ---------------------------------------------------------------------------

const gitCases: Case[] = [];

for (const raw of [
  "Fix Bug!",
  "  \"FIX//Calendar recruitment filter\" ",
  "Team / Jules.lock/",
  "Équipe/ışık",
  "Don't lose the user’s draft",
  "feat/Add Search",
  "fix/name",
  "a..b//c__d--e",
  "___",
  "---",
  "",
  "   ",
  "refs/heads/feature/x",
  "v1.2.3",
  "修复 login",
  "Straßenbahn GROẞ",
  "Łódź sklep",
  "Aŉa",
  "x".repeat(100),
  "a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p",
  "CON",
]) {
  gitCases.push(C("sanitizeBranchFragment", [raw], GitMod.sanitizeBranchFragment(raw)));
  gitCases.push(C("sanitizeFeatureBranchName", [raw], GitMod.sanitizeFeatureBranchName(raw)));
  gitCases.push(C("branchNameFromTitle", [raw], GitMod.branchNameFromTitle(raw)));
  gitCases.push(C("flattenTemporaryWorktreeBranchName", [raw], GitMod.flattenTemporaryWorktreeBranchName(raw)));
  gitCases.push(C("isTemporaryWorktreeBranch", [raw], GitMod.isTemporaryWorktreeBranch(raw)));
  gitCases.push(C("sanitizeNewRefName", [raw], GitMod.sanitizeNewRefName(raw)));
}

for (const raw of [
  "Fix the login redirect when the session has expired",
  "Größe in src/ui.ts",
  "修复 login",
  "#1234",
  "Add Search",
  "feat/Add Search",
  "A very long title that should be cut at a whole word boundary before forty characters",
  "ExactlyFortyCharactersLongTitleHere!!",
  "  leading   spaces  ",
  "no letters 123",
]) {
  gitCases.push(C("branchNameFromTitle", [raw], GitMod.branchNameFromTitle(raw)));
  for (const naming of [
    undefined,
    { mode: "semantic", prefix: "t3code", instructions: "" },
    { mode: "static", prefix: " Team / Jules.lock/", instructions: "" },
    { mode: "static", prefix: "Équipe/ışık", instructions: "" },
    { mode: "static", prefix: "", instructions: "" },
    { mode: "custom", prefix: "ignored", instructions: "" },
    { mode: "static", prefix: "///", instructions: "" },
  ] as Array<any>) {
    gitCases.push(C("formatGeneratedBranchName", [raw, naming ?? null], GitMod.formatGeneratedBranchName(raw, naming)));
  }
}

for (const [existing, base, isLeaf] of [
  [[], "fix/name", true],
  [["fix/name"], "fix/name", true],
  [["fix/name", "fix/name-2"], "fix/name", true],
  [["fix/name/sub"], "fix/name", true],
  [["fix/name/sub"], "fix/name", false],
  [["fix/name-2/sub"], "fix/name", true],
  [["a/b", "a-2/b"], "a", true],
  [["a-2", "a-3"], "a", true],
] as Array<[string[], string, boolean]>) {
  gitCases.push(
    C("resolveBranchNameSuffix", [existing, base, isLeaf], GitMod.resolveBranchNameSuffix(new Set(existing), base, isLeaf)),
  );
}

for (const [existing, preferred] of [
  [["FIX/refine-toolbar", "fix/refine-toolbar-2"], "fix/refine-toolbar"],
  [["fix"], "fix/name"],
  [["fix/name/sub", "FIX/name-2/sub", "fix/name-3-extra/sub"], "fix/name"],
  [["fix", "fix-2/name/sub"], "fix/name"],
  [[], undefined],
  [[], ""],
  [[], "  "],
  [["feature/update"], undefined],
  [["FEATURE/UPDATE-2"], undefined],
  [["feature/update/sub"], "feature/update"],
] as Array<[string[], string | undefined]>) {
  gitCases.push(
    C("resolveAutoFeatureBranchName", [existing, preferred ?? null], GitMod.resolveAutoFeatureBranchName(existing, preferred)),
  );
}

for (const [branch, remote] of [
  ["origin/main", undefined],
  ["origin/feature/x", "origin"],
  ["upstream/feature/x", "upstream"],
  ["upstream/feature/x", "origin"],
  ["origin/feature/x", "up"],
  ["feature/x", undefined],
  ["/feature", undefined],
  ["feature/", undefined],
  ["a/b/c", undefined],
  ["main", undefined],
  ["", undefined],
] as Array<[string, string | undefined]>) {
  gitCases.push(
    C("deriveLocalBranchNameFromRemoteRef", [branch, remote ?? null], GitMod.deriveLocalBranchNameFromRemoteRef(branch, remote)),
  );
}

for (const hex of ["deadbeef", "DEADBEEF", "zz-dead-beef-1234", "0123456789abcdef", "", "ffffffff", "ab"]) {
  gitCases.push(
    C(
      "buildTemporaryWorktreeBranchNameHex",
      [hex],
      GitMod.buildTemporaryWorktreeBranchName(() => hex),
    ),
  );
}

const REMOTES = [
  "git@github.com:T3Tools/T3Code.git",
  "https://github.com/T3Tools/T3Code.git",
  "ssh://git@github.com/T3Tools/T3Code",
  "ssh://git@github.com/T3Tools%2FT3Code.git",
  "https://github.com/T3Tools/T3Code.git?view=compact",
  "https://github.com/T3Tools/T3Code.git#section",
  "https://code.example.test/team/%C3%84pp.git",
  "git@code.example.test:team/Äpp.git",
  "git@gitlab.bücher.de:grp/proj.git",
  "ssh://gitlab.bücher.de/grp/proj",
  "ssh://git@code.example.test/owner/repo.git.git",
  "git@code.example.test:owner/repo.git.git",
  "ssh://git@code.example.test/team/spec#2026.git",
  "git://code.example.test/team/spec#2026.git",
  "git@code.example.test:/team/spec#2026.git",
  "git@code.example.test:/team/spec%232026.git",
  "git@gitlab.com:T3Tools/platform/T3Code.git",
  "https://gitlab.com/T3Tools/platform/T3Code.git",
  "https://gitlab.company.com:8443/team/project.git",
  "ssh://git@gitlab.company.com:2222/team/project.git",
  "helper::https://deploy:s3cr3ttok@git.example.com/team/repo.git",
  "Helper::ftp://deploy:s3cr3ttok@git.example.com/repo.git",
  "https://deploy:s3cr3ttok@git.example.com/Repo.git",
  "https://alice@corp.com:s3cr3ttok@git.example.com/repo.git",
  "https://0123abcd@git.example.com/repo.git?key=0123abcd#x",
  "ftp://deploy:s3cr3ttok@git.example.com/team/repo.git",
  "ssh://git:s3cr3ttok@git.example.com:2222/repo.git",
  "ssh://alice@corp.com:s3cr3ttok@git.example.com/repo.git",
  "ssh://git@git.example.com/repo.git",
  "https://git.example.com/repo.git",
  "https://git.example.com/repo.git.git",
  "git+ssh://git@git.example.com/srv/app/.git",
  "https://git.example.com/repo@v2.git",
  "/srv/git/Repo.git",
  "",
  "   ",
  "not a remote",
  "C:\\repos\\project",
  "file:///srv/git/repo.git",
  "ssh://[::1]:2222/team/repo.git",
  "[::1]:team/repo.git",
  "user@[2001:db8::1]:repo.git",
  "https://example.com/",
  "https://example.com",
  "https://example.com/a",
  "https://example.com/A/B/C.git",
  "ssh://git@example.com:22/owner/repo",
  "git://example.com/owner/repo.git",
  "https://user:pass@example.com/owner/repo.git/",
  "https://example.com/owner/repo.git?x=1#y",
  "https://example.com/owner/re%20po.git",
  "https://example.com/owner/r%2Fp.git",
  "https://example.com/owner/r%zzp.git",
  "https://example.com/owner/%C3%84.git",
  "https://example.com/owner/Ä.git",
  "git@example.com:owner/r%20p.git",
  "git@example.com:owner/r%2Fp.git",
  "git@example.com:owner/Ä.git",
  "ssh.dev.azure.com:v3/org/proj/repo",
  "ssh://git@ssh.dev.azure.com/v3/org/proj/repo",
  "vs-ssh.visualstudio.com:v3/org/proj/repo",
  "git@github.com:owner/repo.GIT",
  "GIT@GITHUB.COM:Owner/Repo.GIT",
  "https://github.com:443/Owner/Repo",
  "http://github.com/Owner/Repo.git",
  "https://www.github.com/Owner/Repo.git",
  "git@github.com:owner/repo.git ",
  "  https://github.com/owner/repo.git  ",
];

for (const remote of REMOTES) {
  gitCases.push(C("normalizeGitRemoteUrl", [remote], GitMod.normalizeGitRemoteUrl(remote)));
  gitCases.push(C("parseGitRemoteRepository", [remote], GitMod.parseGitRemoteRepository(remote)));
  gitCases.push(
    C("parseGitRemoteRepositoryKeep", [remote], GitMod.parseGitRemoteRepository(remote, { keepGitSuffix: true })),
  );
  gitCases.push(C("decodeGitRemotePathSeparators", [remote], GitMod.decodeGitRemotePathSeparators(remote)));
}

for (const path of [
  "",
  "a",
  "a/b",
  "A/B/C",
  "a%20b/c%28d%29",
  "a (b)/c",
  "a%2Fb/c",
  "a%2fb/c",
  "team/Äpp",
  "team/%C3%84pp",
  "team/äpp",
  "a%25b/c",
  "a%zz/c",
  "a%2/c",
  "a%",
  "/leading/slash",
  "trailing/",
  "a//b",
  "a/b/",
]) {
  gitCases.push(C("canonicalRepositoryPath", [path], GitMod.canonicalRepositoryPath(path)));
  gitCases.push(C("canonicalScpRepositoryPath", ["ssh.dev.azure.com", path], GitMod.canonicalScpRepositoryPath("ssh.dev.azure.com", path)));
  gitCases.push(C("canonicalScpRepositoryPath", ["example.com", path], GitMod.canonicalScpRepositoryPath("example.com", path)));
}

for (const value of [
  "true",
  "yes",
  "on",
  "1",
  "2",
  "-1",
  "+1",
  "01",
  "0x10",
  "1k",
  "1m",
  "1g",
  "2147483647",
  "-2147483648",
  "false",
  "no",
  "off",
  "0",
  "-0",
  "00",
  "0x0",
  "0k",
  "08",
  "1.5",
  "2no",
  "2g",
  "2147483648",
  "-2147483649",
  "TRUE",
  "True",
  "Yes",
  "ON",
  " 1",
  "1 ",
  "\t1",
  "1\t",
  "0x1F",
  "-0x10",
  "+1k",
  "-1k",
  "0x",
  "",
]) {
  gitCases.push(C("isBareGitConfig", [`[core]\nbare = ${value}\n`], GitMod.isBareGitConfig(`[core]\nbare = ${value}\n`)));
}

for (const config of [
  "[core]\nbare = 2\nbare = 0\n",
  "[core]\nbare = false\nbare = -2\n",
  '[core]\nbare = " 1"\n',
  '[core]\nbare = "1 "\n',
  "[core] # note\u2028more\nbare = true\n",
  "[core]\nbare # note\u2029more\n",
  "[core]\nbare\n",
  "[core]\nbare = true\n[other]\nbare = false\n",
  "[core] bare = true\n",
  "[core \"sub\"]\nbare = true\n",
  "[Core]\nbare = true\n",
  "[core]\nBARE = true\n",
  "\uFEFF[core]\nbare = true\n",
  "[core]\nbare = \\\ntrue\n",
  "[core]\nbare = tru\\\ne\n",
  "[core]\nbare = \"tr\\\nue\"\n",
  "[core]\nbare = true # comment\n",
  "[core]\nbare = true ; comment\n",
  "[core]\nbare = \"true#notcomment\"\n",
  "",
  "[core]\n",
]) {
  gitCases.push(C("isBareGitConfig", [config], GitMod.isBareGitConfig(config)));
}

const ORIGIN_CONFIGS = [
  [
    "[core]",
    "\trepositoryformatversion = 0",
    '[remote "upstream"]',
    "\turl = https://github.com/other/repo.git",
    '[remote "origin"]',
    "\turl = git@github.com:pingdotgg/t3code.git",
    "\tfetch = +refs/heads/*:refs/remotes/origin/*",
    '[branch "main"]',
    "\tremote = origin",
  ].join("\n"),
  [
    '[remote "origin"]',
    "url = https://example.com/acme/old.git",
    '[remote "upstream"]',
    "url = https://example.com/acme/upstream.git",
    '[remote "origin"]',
    "url =",
  ].join("\n"),
  [
    '[remote "origin"]',
    "url = https://example.com/acme/old.git",
    '[remote "upstream"]',
    "url = https://example.com/acme/upstream.git",
    '[remote "origin"]',
    "url =",
    "url = https://example.com/acme/new.git",
    "url = https://example.com/acme/mirror.git",
  ].join("\n"),
  '[remote "origin"]\n\turl = "/srv/a\\tb\\nc\\bd\\\\e\\"f.git"',
  '[remote "origin"]\n\turl = " /srv/a b "',
  '[remote "origin"]\n\turl = "" /srv/y',
  '[remote "origin"]\n\turl = /srv/z ""',
  '[remote "origin"]\n\turl = /srv/a\tb',
  '[remote "origin"]\n\turl = /srv/a   "" b',
  '[remote "origin"]\n\turl = "\\t/srv/t" # note',
  '[remote "origin"]\n\turl = /srv/q   # note',
  '[remote "origin"]\n\turl = " "\n\turl = https://github.com/example/second.git',
  '[remote "origin"]\n\turl = "\\t"\n\turl = https://github.com/example/second.git',
  '\uFEFF[remote "origin"]\n\turl = https://github.com/acme/repo.git',
  '[remote "upstream"]\n\turl = https://github.com/acme/repo.git\n[remote "fork"]\n\turl = https://github.com/me/repo.git',
  '[remote "origin"]\n\turl = "https://example.com/a b.git" # c\n\turl = https://second',
  '[remote.origin]\n\turl = https://example.com/dotted.git',
  '[remote "Origin"]\n\turl = https://example.com/upper.git',
  '[remote "origin"]\n\turl = https://example.com/first.git\n[remote "origin"]\n\turl = https://example.com/second.git',
  '[remote "a\\"b"]\n\turl = https://example.com/quoted.git',
  '[remote "origin"]\n\turl = "a\\nb\\tc\\bd\\\\e\\"f"',
  "[remote \"origin\"]\nurl = https://example.com/x.git ; comment\n",
  '[remote "origin"]\nurl = https://example.com/x.git#frag',
  '[remote "origin"]\nURL = https://example.com/upperkey.git',
  '[remote "origin"]\n  url   =   https://example.com/spaced.git  ',
  "[core]\n\tbare = false\n",
  '[remote "origin"]\n\turl = \\\nhttps://example.com/continued.git',
  '[remote "origin"]\n\turl = "https://example.com/a\\\nb"',
  "",
];
for (const config of ORIGIN_CONFIGS) {
  gitCases.push(C("parseOriginUrlFromGitConfig", [config], GitMod.parseOriginUrlFromGitConfig(config)));
}

for (const [name, query] of [
  ["fix/cafe\u0301", "CAF\u00c9"],
  ["fix/caf\u00e9", "cafe\u0301"],
  ["fix/caf\u00e9\u0327", "caf\u00e9"],
  ["feat/caf\u00e9-bar", "cafe-bar"],
  ["feature/Add-Search", "add search"],
  ["feature/Add-Search", "ADD"],
  ["main", "MAIN"],
  ["fix/\u03a3", "\u03c2"],
  ["fix/\u03c3", "\u03c2"],
  ["fix/caf\u00e9", "cafe"],
  ["fix/cafe", "caf\u00e9"],
  ["fix/\u00c9quipe", "equipe"],
  ["fix/\u00c9quipe", "ÉQUIPE"],
  ["fix/don\u2019t", "don't"],
  ["fix/don't", "don\u2019t"],
  ["fix/\ud55c\uae00", "\ud55c"],
  ["fix/\ud55c\uae00", "\u1112\u1161\u11ab"],
  ["fix/\u0439", "\u0438"],
  ["", ""],
  ["abc", ""],
  ["", "a"],
  ["fix/caf\u00e9", "CAF\u00c9\u0327"],
]) {
  gitCases.push(C("refSearchMatches", [name, query], GitMod.refSearchMatches(name, query)));
}

for (const [ref, locals] of [
  [{ name: "origin/main", isRemote: true, remoteName: "origin" }, ["main"]],
  [{ name: "origin/main", isRemote: true, remoteName: "origin" }, ["master"]],
  [{ name: "upstream/main", isRemote: true, remoteName: "upstream" }, ["main"]],
  [{ name: "main", isRemote: false, remoteName: "origin" }, ["main"]],
  [{ name: "origin/feature/x", isRemote: true, remoteName: "origin" }, ["feature/x"]],
  [{ name: "origin/feature/x", isRemote: true }, ["feature/x"]],
  [{ name: "origin/", isRemote: true, remoteName: "origin" }, [""]],
] as Array<[any, string[]]>) {
  gitCases.push(
    C("isOriginRefShadowedByLocal", [ref, locals], GitMod.isOriginRefShadowedByLocal(ref, new Set(locals))),
  );
}

const REFS = [
  { name: "main", isRemote: false },
  { name: "origin/main", isRemote: true, remoteName: "origin" },
  { name: "origin/feature", isRemote: true, remoteName: "origin" },
  { name: "feature", isRemote: false },
  { name: "upstream/main", isRemote: true, remoteName: "upstream" },
  { name: "origin/other", isRemote: true, remoteName: "origin" },
  { name: "origin/dev", isRemote: true, remoteName: "origin" },
  { name: "origin/upstream", isRemote: true, remoteName: "origin" },
  { name: "upstream/upstream", isRemote: true, remoteName: "upstream" },
];
gitCases.push(C("dedupeRemoteBranchesWithLocalMatches", [REFS], GitMod.dedupeRemoteBranchesWithLocalMatches(REFS as any)));

const LOCAL_STATUS = {
  isRepo: true,
  hasPrimaryRemote: true,
  isDefaultRef: false,
  refName: "feature/demo",
  hasWorkingTreeChanges: true,
  workingTree: { files: [{ path: "src/demo.ts", insertions: 1, deletions: 0 }], insertions: 1, deletions: 0 },
};
const REMOTE_STATUS = { hasUpstream: true, aheadCount: 2, behindCount: 1, pr: null };
gitCases.push(C("mergeGitStatusParts", [LOCAL_STATUS, null], GitMod.mergeGitStatusParts(LOCAL_STATUS as any, null)));
gitCases.push(C("mergeGitStatusParts", [LOCAL_STATUS, REMOTE_STATUS], GitMod.mergeGitStatusParts(LOCAL_STATUS as any, REMOTE_STATUS as any)));
gitCases.push(
  C(
    "applyGitStatusStreamEvent",
    [null, { _tag: "snapshot", local: LOCAL_STATUS, remote: REMOTE_STATUS }],
    GitMod.applyGitStatusStreamEvent(null, { _tag: "snapshot", local: LOCAL_STATUS, remote: REMOTE_STATUS } as any),
  ),
);
gitCases.push(
  C(
    "applyGitStatusStreamEvent",
    [null, { _tag: "remoteUpdated", remote: REMOTE_STATUS }],
    GitMod.applyGitStatusStreamEvent(null, { _tag: "remoteUpdated", remote: REMOTE_STATUS } as any),
  ),
);
const CURRENT_STATUS = {
  ...LOCAL_STATUS,
  sourceControlProvider: { kind: "github", name: "GitHub", baseUrl: "https://github.com" },
  hasOnlyOriginRemote: true,
  headSha: "abc123",
  branchChanges: { files: [], insertions: 0, deletions: 0 },
  ...REMOTE_STATUS,
  aheadOfDefaultCount: 3,
  refsRevision: "rev1",
};
gitCases.push(
  C(
    "applyGitStatusStreamEvent",
    [CURRENT_STATUS, { _tag: "remoteUpdated", remote: { hasUpstream: true, aheadCount: 4, behindCount: 0, pr: null } }],
    GitMod.applyGitStatusStreamEvent(CURRENT_STATUS as any, { _tag: "remoteUpdated", remote: { hasUpstream: true, aheadCount: 4, behindCount: 0, pr: null } } as any),
  ),
);
gitCases.push(
  C(
    "applyGitStatusStreamEvent",
    [CURRENT_STATUS, { _tag: "localUpdated", local: { ...LOCAL_STATUS, refName: "feature/other" } }],
    GitMod.applyGitStatusStreamEvent(CURRENT_STATUS as any, { _tag: "localUpdated", local: { ...LOCAL_STATUS, refName: "feature/other" } } as any),
  ),
);
gitCases.push(C("worktreeBranchPrefix", [], GitMod.WORKTREE_BRANCH_PREFIX));
writeJson("git.json", { module: "git", cases: gitCases });

// ---------------------------------------------------------------------------
// terminal_output.json
// ---------------------------------------------------------------------------

const terminalCases: Case[] = [];
const EMPTY = TerminalMod.EMPTY_TERMINAL_OUTPUT;

const feedState = (chunks: string[], maxChars?: number) => {
  let state = EMPTY;
  for (const chunk of chunks) state = TerminalMod.appendTerminalOutput(state, chunk, maxChars);
  return state;
};

const TERMINAL_INPUTS: Array<[string, string]> = [
  ["progress bar", "[1/3]\r[2/3]\r[3/3] done\nnext"],
  ["bar that ends each frame with a return", "10%\r20%\r"],
  ["erased line", "installing\r\u001b[Kadded 3 packages\nold\u001b[2K\u001b[1Gnew"],
  ["stray return", "file.cpp\r|\nnext"],
  ["trailing backspace", "[....]\b\nnext"],
  ["bar that moves within its line", "[   ] 1/2\u001b[8D=\u001b[4C2\u001b[2G=="],
  ["right-aligned status", "test\u001b[8Gok\u001b[2Cend"],
  ["tabbed status redraw", "lint:   FAIL\r\tPASS\tok"],
  ["spinner cleared at the end", "⠋ working\r\u001b[K"],
  ["spinner that backs up", "10%\b\b\b20%\b\b\b30%"],
  ["CRLF", "one\tfield\r\ntwo\tfield\r\r\n"],
  ["title, link and mode sequences", "a\u001b]0;title\u0007b\u001b]8;;http://x\u001b\\c\u001b[?25l\u001b(Bd"],
  ["title with a return inside", "a\u001b]0;x\ry\u0007b"],
  ["unterminated title", "ok\u001b]0;title\nafter"],
  ["interrupted escape", "a\u001b[1;\u001b[32mb\u001b[0m"],
  ["redraw inside a cut-off escape", "50%\u001b[1\r\u001b]0;zsh\u0007\u001b[K100%\n"],
  ["cursor movement between rows", "a: 10%\n\u001b[1A\u001b[2Ka: 90%\n"],
  ["ansi colors", "\u001b[31mred\u001b[0m plain \u001b[1;32mbold green\u001b[39m"],
  ["256 colors", "\u001b[38;5;196mred\u001b[38;5;46mgreen\u001b[0m"],
  ["truecolor", "\u001b[38;2;255;128;0m orange \u001b[48;2;0;0;255m blue bg \u001b[0m"],
  ["colon sgr", "\u001b[4:3mcurly underline\u001b[0m \u001b[38:2::10:20:30m rgb\u001b[0m"],
  ["dim italic strike", "\u001b[2;3;9;7mdim\u001b[0m"],
  ["erase variations", "abcdef\u001b[3G\u001b[1Kxy\u001b[K"],
  ["erase line all", "abc\ndef\u001b[2K"],
  ["move up and down", "a\nb\nc\u001b[2A\u001b[1Bx"],
  ["tabs", "a\tb\tc\n12345678\tx"],
  ["lone escape", "a\u001b"],
  ["osc with st", "a\u001b]0;t\u001b\\b"],
  ["osc split terminator", "a\u001b]0;t\u001b"],
  ["dcs", "a\u001bP1;2|data\u001b\\b"],
  ["apc", "a\u001b_apc\u001b\\b"],
  ["sos", "a\u001bXsos\u001b\\b"],
  ["pm", "a\u001b^pm\u001b\\b"],
  ["c0 controls", "a\u0000b\u0007c\u000bd\u001fe\u007ff"],
  ["long unfinished escape", "a\u001b[1" + "1".repeat(100)],
  ["long csi params", "\u001b[" + "1;".repeat(40) + "31mred\u001b[0m"],
  ["reset mid line", "abc\u001b[0mdef"],
  ["bold off", "\u001b[1mbold\u001b[22mnormal"],
  ["color off", "\u001b[31mred\u001b[39mnormal"],
  ["bg off", "\u001b[41mred\u001b[49mnormal"],
  ["inverse", "\u001b[7minv\u001b[27mnormal"],
  ["underline off", "\u001b[4mu\u001b[24mn"],
  ["italic off", "\u001b[3mi\u001b[23mn"],
  ["strike off", "\u001b[9ms\u001b[29mn"],
  ["bad color values", "\u001b[38;2;999;0;0mx\u001b[38;5;300my"],
  ["underline color", "\u001b[58;2;1;2;3mx"],
  ["empty sgr", "\u001b[mnormal"],
  ["semicolon empty", "\u001b[;31mred"],
  ["cursor forward", "a\u001b[5Cb"],
  ["cursor back", "abcdef\u001b[3Dx"],
  ["cursor col", "abcdef\u001b[3Gx"],
  ["cursor col zero", "abcdef\u001b[0Gx"],
  ["cursor back huge", "abc\u001b[99Dx"],
  ["cursor col huge", "abc\u001b[999Gx"],
  ["redraw with unicode", "héllo\rwörld"],
  ["emoji", "🎉 done\r✅ ok"],
  ["surrogate pair split", "😀😀\rX"],
  ["mixed redraw and newline", "a\rb\nc\rd\ne"],
  ["erase then write past end", "abc\u001b[Kdef"],
  ["cursor beyond line end", "a\u001b[10Gb"],
  ["carriage returns trailing", "abc\r\r\r"],
  ["carriage returns then char", "abc\r\r\rd"],
];

for (const [_name, input] of TERMINAL_INPUTS) {
  terminalCases.push(C("normalizeTerminalOutput", [input], TerminalMod.normalizeTerminalOutput(input)));
  terminalCases.push(C("terminalOutputPlainText", [input], TerminalMod.terminalOutputPlainText(input)));
  terminalCases.push(C("appendTerminalOutput", [[input], null], feedState([input])));
  terminalCases.push(
    C(
      "appendTerminalOutput",
      [[...input], null],
      feedState([...input]),
    ),
  );
  for (let cut = 1; cut < input.length; cut += Math.max(1, Math.floor(input.length / 4))) {
    // Blood strings are valid UTF-8 scalars and cannot hold a lone surrogate half; skip cuts
    // that split a UTF-16 surrogate pair.
    if (/[\udc00-\udfff]/.test(input[cut] ?? "")) continue;
    terminalCases.push(
      C("appendTerminalOutput", [[input.slice(0, cut), input.slice(cut)], null], feedState([input.slice(0, cut), input.slice(cut)])),
    );
  }
}

terminalCases.push(
  C("appendTerminalOutput", [["\u001b[31mred\nstill\u001b[0m\rplain"], null], feedState(["\u001b[31mred\nstill\u001b[0m\rplain"])),
);
terminalCases.push(
  C(
    "appendTerminalOutput",
    [Array.from({ length: 50 }, (_, i) => `\r\u001b[32m${i}%`), null],
    feedState(Array.from({ length: 50 }, (_, i) => `\r\u001b[32m${i}%`)),
  ),
);
terminalCases.push(
  C(
    "appendTerminalOutput",
    [Array.from({ length: 50 }, () => "\u001b[32m|\u001b[0m\b"), null],
    feedState(Array.from({ length: 50 }, () => "\u001b[32m|\u001b[0m\b")),
  ),
);
for (const [chunks, max] of [
  [["abcdefgh\nij\nklmnop"], 8],
  [["\u001b[31mred\n", "still red\n", "and here"], 10],
  [["\u001b[31m!xxxxxxxx"], 8],
  [["\u001b[31mxxxxxxxx"], 8],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 6],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 12],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 1],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 2],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 3],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 4],
  [["aaaa\u001b[31mbbbb\u001b[0mcccc"], 5],
  [["a".repeat(20).replace("a", "\u001b[31m") + "\n" + "a".repeat(20), "\rOK"], 20],
  [["\u001b[31mred\n\u001b[0m" + "a".repeat(20), "\u001b[2K\r\tOK"], 20],
  [Array.from({ length: 2000 }, (_, i) => `line ${i}\n`), 1000],
] as Array<[string[], number]>) {
  terminalCases.push(C("appendTerminalOutput", [chunks, max], feedState(chunks, max)));
}
terminalCases.push(
  C(
    "appendTerminalOutput",
    [["a\u001b]1337;File=", "x".repeat(200_000)], null],
    feedState(["a\u001b]1337;File=", "x".repeat(200_000)]),
  ),
);
terminalCases.push(
  C(
    "appendTerminalOutput",
    [["a\u001b]1337;File=", "x".repeat(200_000), "\u0007b"], null],
    feedState(["a\u001b]1337;File=", "x".repeat(200_000), "\u0007b"]),
  ),
);
terminalCases.push(
  C(
    "appendTerminalOutput",
    [[`a\u001b[${"1".repeat(200_000)}`], null],
    feedState([`a\u001b[${"1".repeat(200_000)}`]),
  ),
);

const spanInputs = [
  "",
  "plain text",
  "\u001b[31mred\u001b[0m plain",
  "\u001b[1mbold\u001b[22m normal",
  "\u001b[31;1;4mstyled\u001b[0m",
  "\u001b[38;5;196mred\u001b[38;5;46mgreen\u001b[0m",
  "\u001b[38;2;255;128;0m orange \u001b[48;2;0;0;255m blue bg \u001b[0m",
  "\u001b[38;5;232mgray\u001b[38;5;255mwhite\u001b[0m",
  "\u001b[90mbright black\u001b[97mbright white\u001b[0m",
  "\u001b[41mred bg\u001b[0m \u001b[101mbright bg\u001b[0m",
  "\u001b[7minverse\u001b[0m",
  "\u001b[2mdim\u001b[0m",
  "\u001b[2;41mdim on red\u001b[0m",
  "\u001b[3;4;9mstyle\u001b[0m",
  "\u001b[31mred \u001b[39mnormal",
  "\u001b[31mred\u001b[0m\u001b[31mred2\u001b[0m",
  "\u001b[31;42mred on green\u001b[0m",
  "\u001b[32;41mgreen on red\u001b[0m",
  "\u001b[38;5;21mblue on default\u001b[0m",
  "\u001b[48;5;21mwhite on blue\u001b[0m",
  "before \u001b[31mafter",
  "\u001b[31m",
  "\u001b[31mred\u001b[38;2;10;20;30mrgb\u001b[0m",
  "\u001b[4:3mcurly\u001b[0m",
  "\u001b[38:2::10:20:30mrgb\u001b[0m",
  "\u001b[0mplain",
  "\u001b[1;31;44mbold red blue\u001b[0m",
  "\u001b[31mred\u001b[31mred\u001b[0m",
  "\u001b[2;3;4;7;9mall\u001b[0m",
  "\u001b[38;5;7mindexed7\u001b[0m",
  "\u001b[38;5;15mindexed15\u001b[0m",
  "\u001b[38;5;16mindexed16\u001b[0m",
  "\u001b[38;5;231mindexed231\u001b[0m",
  "\u001b[38;5;232mindexed232\u001b[0m",
  "\u001b[38;5;255mindexed255\u001b[0m",
  "tab\there",
  "\u001b[31ma\u001b[0mb\u001b[31mc\u001b[0m",
  "\u001b[31mred\nnext\u001b[0m",
];
for (const text of spanInputs) {
  terminalCases.push(C("terminalOutputSpansDark", [text], TerminalMod.terminalOutputSpans(text, TerminalMod.TERMINAL_PALETTES.dark)));
  terminalCases.push(C("terminalOutputSpansLight", [text], TerminalMod.terminalOutputSpans(text, TerminalMod.TERMINAL_PALETTES.light)));
}
terminalCases.push(
  C(
    "terminalOutputSpansDark",
    ["\u001b[31mred\u001b[0m\u001b[32mgreen\u001b[0m", 1],
    TerminalMod.terminalOutputSpans("\u001b[31mred\u001b[0m\u001b[32mgreen\u001b[0m", TerminalMod.TERMINAL_PALETTES.dark, 1),
  ),
);

const bufferInputs: Array<[string, (i: number) => string]> = [
  ["short lines", (i) => `line ${i}\n`],
  ["a colour left open across lines", (i) => `\u001b[3${i % 8}mline ${i}\n`],
  ["redraws and split escapes", (i) => ["10%", "\r\u001b[3", "1m20%", "\r\n"][i % 4]!],
  ["lines longer than the tail", (i) => (i % 40 === 0 ? "z".repeat(300) : `${i}\n`)],
  ["redraws after the tail drops every newline", (i) => (i % 7 === 0 ? "\r\u001b[Kok" : "a".repeat(30))],
];
for (const [name, make] of bufferInputs) {
  for (const max of [20, 64, 200]) {
    const chunks = Array.from({ length: 60 }, (_, i) => make(i));
    const buffer = new TerminalMod.TerminalOutputBuffer(max);
    const snaps: unknown[] = [];
    for (const chunk of chunks) {
      buffer.append(chunk);
      snaps.push(J(buffer.read()));
    }
    terminalCases.push(C("terminalOutputBuffer", [max, chunks], { final: J(buffer.read()), truncated: buffer.truncated, snaps }));
  }
}
terminalCases.push(C("terminalOutputTailChars", [], TerminalMod.TERMINAL_OUTPUT_TAIL_CHARS));
terminalCases.push(C("terminalPalettes", [], TerminalMod.TERMINAL_PALETTES));
writeJson("terminal_output.json", { module: "terminal_output", cases: terminalCases });

// ---------------------------------------------------------------------------
// feature_flags.json
// ---------------------------------------------------------------------------

const flagResult = (list: string | undefined) => {
  const v = Effect.runSync(FeatureFlags.resolve(list));
  return {
    secretProviders: v.secretProviders,
    homeWidgets: v.homeWidgets,
    githubAppClientId: Option.isSome(v.githubAppClientId) ? v.githubAppClientId.value : null,
  };
};
const featureFlagCases: Case[] = [];
for (const list of [
  undefined,
  "",
  "secret_providers",
  "secret_providers=true",
  "secret_providers=false",
  "secret_providers=TRUE",
  "secret_providers=True",
  "secret_providers=yes",
  "secret_providers=no",
  "secret_providers=on",
  "secret_providers=off",
  "secret_providers=1",
  "secret_providers=0",
  "secret_providers=y",
  "secret_providers=n",
  "secret_providers= true ",
  "secret_providers=maybe",
  " secret_providers , typo_flag ",
  "home_widgets",
  "home_widgets=false",
  "secret_providers=0,github_app_client_id=Iv23=x",
  "github_app_client_id=Iv23,secret_providers=maybe",
  " home_widgets = 1 , github_app_client_id = abc ",
  "github_app_client_id=",
  "github_app_client_id= x=y ",
  ",,secret_providers",
  "secret_providers=,home_widgets",
  "SECRET_PROVIDERS",
  "secret_providers=false,home_widgets=true",
  "secret_providers=true,secret_providers=false",
  "secret_providers=false,secret_providers=true",
  "=x,secret_providers",
  "github_app_client_id=a,github_app_client_id=b",
  "secret_providers=1,",
  " ",
  "secret_providers=\t",
  "secret_providers= true\t",
]) {
  featureFlagCases.push(C("resolve", [list ?? null], flagResult(list)));
}
writeJson("feature_flags.json", { module: "feature_flags", cases: featureFlagCases });

// ---------------------------------------------------------------------------
// semver.json
// ---------------------------------------------------------------------------

const semverCases: Case[] = [];
const SEMVER_VALUES = [
  "0",
  "1",
  "v1",
  "1.2",
  "1.2.3",
  " v1.2.3 ",
  "1.2.3-alpha",
  "1.2.3-alpha.1",
  "1.2.3-0.3.7",
  "1.2.3-x.7.z.92",
  "1.2.3-x-y-z.--",
  "1.2.3+build",
  "1.2.3-alpha+build.1",
  "01.2.3",
  "1.02.3",
  "1.2.03",
  "1.2.3-",
  "1.2.3+",
  "1.2.3-.",
  "1.2.3-alpha..1",
  "1.2.3-alpha.",
  "1.2.3.4",
  "1..2",
  ".1.2",
  "1.2.",
  "v",
  "vv1.2.3",
  "V1.2.3",
  "1.2.3-ä",
  "1.2.3+ä",
  "9007199254740993.0.0",
  "-1.2.3",
  "1.-2.3",
  "1.2.-3",
  "",
  "   ",
  "abc",
  "1.x.3",
];
for (const v of SEMVER_VALUES) {
  semverCases.push(C("parseSemver", [v], SemverMod.parseSemver(v)));
}
const COMPARE_PAIRS: Array<[string, string]> = [
  ["1.2.3", "1.2.3"],
  ["1.2.3", "1.2.4"],
  ["1.2.4", "1.2.3"],
  ["1.10.0", "1.2.0"],
  ["2.0.0", "1.9.9"],
  ["20", "9"],
  ["18", "18.0.0"],
  ["1.0.0-Z", "1.0.0-a"],
  ["1.0.0-alpha-1", "1.0.0-alpha1"],
  ["1.0.0-9007199254740992", "1.0.0-9007199254740993"],
  ["2.1.111-beta.1", "2.1.111"],
  ["1.0.0-alpha", "1.0.0-alpha.1"],
  ["1.0.0-alpha.1", "1.0.0-alpha.beta"],
  ["1.0.0-beta", "1.0.0-beta.2"],
  ["1.0.0-beta.2", "1.0.0-beta.11"],
  ["1.0.0-rc.1", "1.0.0"],
  ["1.0.0+build1", "1.0.0+build2"],
  ["1.0.0-a+b1", "1.0.0-a+b2"],
  ["v1.2.3", "1.2.3"],
  ["01.2.3", "1.2.3"],
  ["1.0.0-1", "1.0.0-a"],
  ["1.0.0-a", "1.0.0-1"],
  ["1.0.0-1.0", "1.0.0-1"],
  ["1.0.0", "1.0.0-0"],
];
for (const [a, b] of COMPARE_PAIRS) {
  semverCases.push(C("compareSemverVersions", [a, b], Math.sign(SemverMod.compareSemverVersions(a, b))));
  semverCases.push(C("compareSemverVersions", [b, a], Math.sign(SemverMod.compareSemverVersions(b, a))));
}
const RANGES = [
  "^22.16 || ^23.11 || >=24.10",
  ">=24.0 <24.10",
  "^0",
  "^0.0",
  "^0.2.3",
  "^0.0.3",
  "^0.0.0",
  ">=24.10",
  "<24.10",
  "<=24.10",
  ">24.10",
  "=24.10",
  "24.10",
  "24.10.x",
  "24.x",
  "*",
  "",
  "||",
  ">= 24.10",
  "^ 24.10",
  ">=  24.10",
  ">=24.10 ||",
  "|| >=24.10",
  "v24.10",
  ">=v24.10",
  ">= 24.10 < 25",
  ">=24.10\t<25",
  ">=24.10\n<25",
  ">24 <24.10",
  "^0.0.0",
  "24.10.0 || 24.11.0",
  "invalid",
  ">=invalid",
  ">=24.10.0.1",
  "  >=24.10  ",
  ">=24.10,<25",
];
const VERSIONS = [
  "22.16.0",
  "23.11.1",
  "24.10.0",
  "22.15.9",
  "23.10.9",
  "24.9.9",
  "24.9.0",
  "24.11.0",
  "24.10.0+vendor.1",
  "24.10.0+vendor..1",
  "24.9.9+vendor.1",
  "0.5.0",
  "0.0.4",
  "0.0.3",
  "0.0.0",
  "0.0.1",
  "0.1.0",
  "0.2.3",
  "0.2.9",
  "0.3.0",
  "1.0.0",
  "v24.10.0",
  " 24.10.0 ",
  "24.10",
  "24.10.0-rc.1",
  "24.10.0-rc.1+build",
  "not-a-version",
  "",
];
for (const range of RANGES) {
  for (const version of VERSIONS) {
    semverCases.push(C("satisfiesSemverRange", [version, range], SemverMod.satisfiesSemverRange(version, range)));
  }
}
writeJson("semver.json", { module: "semver", cases: semverCases });

// ---------------------------------------------------------------------------
// helpers.json (formatBytes, pinOrderKey, diffCutLines, cliArgs, scriptNumber)
// ---------------------------------------------------------------------------

const helperCases: Case[] = [];
for (const n of [0, 1, 512, 1023, 1024, 1025, 1536, 10240, 102400, 1048575, 1048576, 1572864, 10485760, 1073741824, 1099511627776, 1023.9, 1024.9, 10 * 1024, 9.99 * 1024, -1, -1024, 123456789]) {
  helperCases.push(C("formatBytes", [n], formatBytes(n)));
}

for (const [before, after] of [
  [null, null],
  [null, "a"],
  [null, "z"],
  ["a", null],
  ["a", "b"],
  ["a", "c"],
  ["a", "z"],
  ["b", null],
  ["b", "c"],
  ["a", "a"],
  ["b", "a"],
  ["", "a"],
  ["a", ""],
  ["0", "1"],
  ["0a", "0b"],
  ["0a", "1"],
  ["0", "0a"],
  ["0z", "1"],
  ["a", "0a"],
  ["bad!", "b"],
  ["a", "bad!"],
  ["az", "b"],
  ["a", "aa"],
  ["aa", "ab"],
  ["a", "a0"],
  ["a0", "a1"],
  ["0", null],
  ["00", null],
  ["0z", null],
  [null, "0"],
  [null, "00"],
  [null, "0a"],
  [null, "a"],
  ["a", "ab"],
  ["ab", "ac"],
  ["az", "b"],
  ["a", "b0"],
  ["a0", "b"],
  ["zz", null],
] as Array<[string | null, string | null]>) {
  let expected: string | null;
  try {
    expected = PinOrderKey.pinOrderKeyBetween(before, after);
  } catch {
    expected = "THROW";
  }
  helperCases.push(C("pinOrderKeyBetween", [before, after], expected));
}
for (const keys of [
  [] as Array<string | null | undefined>,
  [null, undefined],
  ["a"],
  ["b", "a"],
  ["a", "b"],
  ["0a", "b"],
  ["b", "0a"],
  ["", "a"],
  ["bad!", "a"],
]) {
  let expected: string | null;
  try {
    expected = PinOrderKey.topOfPinnedRunOrderKey(keys);
  } catch {
    expected = "THROW";
  }
  helperCases.push(C("topOfPinnedRunOrderKey", [keys.map((k) => k ?? null)], expected));
}
for (const count of [0, 1, 2, 3, 5, 10, 25, 50, 100]) {
  helperCases.push(C("generateSpreadPinOrderKeys", [count], PinOrderKey.generateSpreadPinOrderKeys(count)));
}
helperCases.push(C("leadingOrderTier", [], PinOrderKey.LEADING_ORDER_TIER));

for (const n of [0, 1, 12, 999, 1000, 1234, 12345, 1234567, 1234567890]) {
  helperCases.push(C("cutLineNote", [n], DiffCutLines.cutLineNote(n)));
}
for (const line of [
  "",
  "plain line",
  "prefix …[12 more characters]",
  "prefix …[1,234 more characters]",
  "prefix …[12 more characters]\r",
  " …[1 more characters]",
  "…[1 more characters]",
  "text …[0 more characters] extra",
  "text …[1,000 more characters]",
  "text …[12 more character]",
]) {
  helperCases.push(C("cutLineNoteStart", [line], DiffCutLines.cutLineNoteStart(line)));
}
for (const patch of [
  "",
  "normal diff\n+ line\n",
  "+ long line …[12 more characters]\n",
  "+ long line …[1,234 more characters]\r\n",
  "x …[1 more characters]",
  "…[12 more characters]",
]) {
  helperCases.push(C("hasCutLines", [patch], DiffCutLines.hasCutLines(patch)));
}

const CLI_ARG_STRINGS: Array<string | undefined> = [
  undefined,
  "",
  "--chrome --model=claude-sonnet-4-6 --debug",
  String.raw`--config model=\"gpt-6.1-sol\" --strict-config`,
  String.raw`--config model="gpt 5" --enable foo\ bar --config=profile='work profile'`,
  "--add-dir /tmp/project\\ --verbose",
  "--add-dir /tmp/project\\\t--verbose",
  "--add-dir /tmp/project\u00a0name --verbose",
  "--add-dir /tmp/project\u2003name --verbose",
  "--add-dir /tmp/project\u2028name --verbose",
  "--add-dir /tmp/project\u2029name --verbose",
  String.raw`--config cacheDir=C:\Users\me --config "quoted=C:\Users\me"`,
  "--effort low -- --effort high --chrome",
  "--",
  "-- --",
  "--flag=",
  "--=value",
  "--a=1=2",
  "-x -y",
  "'single quoted'",
  '"double quoted"',
  "'mixed \"quote\"'",
  String.raw`"escaped \" inside"`,
  String.raw`"back\\slash"`,
  String.raw`"back\$dollar"`,
  String.raw`"back\`tick"`,
  String.raw`"back\n"`,
  String.raw`'single \' escape'`,
  "a\\ b",
  "a\\b",
  "  leading   spaces  ",
  "''",
  '""',
  "a''b",
  'a""b',
  "'unterminated",
  '"unterminated',
  "trailing\\",
  "--bool --next",
  "--val --next",
  "--val=-x",
  "--val=--x",
];
for (const args of CLI_ARG_STRINGS) {
  helperCases.push(C("tokenizeCliArgs", [args ?? null], CliArgs.tokenizeCliArgs(args)));
  helperCases.push(C("parseCliArgs", [args ?? null, null], CliArgs.parseCliArgs(args ?? "")));
  helperCases.push(
    C("parseCliArgs", [args ?? null, { booleanFlags: ["bool", "chrome"], valueFlags: ["val"] }], CliArgs.parseCliArgs(args ?? "", { booleanFlags: ["bool", "chrome"], valueFlags: ["val"] })),
  );
}
for (const [args, options] of [
  [["1.2.3", "--root", "/path", "--github-output"], { booleanFlags: ["github-output"] }],
  [["--github-output", "1.2.3"], { booleanFlags: ["github-output"] }],
  [["--val", "--x"], { valueFlags: ["val"] }],
  [["--val", "next"], { valueFlags: ["val"] }],
  [["--", "--a", "b"], undefined],
  [["--a", "--", "--b"], undefined],
] as Array<[string[], any]>) {
  helperCases.push(C("parseCliArgs", [args, options ?? null], CliArgs.parseCliArgs(args, options)));
}

for (const [tag, text] of [
  ["sup", "9"],
  ["sub", "2"],
  ["sup", "10"],
  ["sub", "123"],
  ["sup", "-3"],
  ["sup", "−3"],
  ["sup", "+2"],
  ["sup", "2+"],
  ["sup", "2−"],
  ["sup", " Ca2+ "],
  ["sub", " 2-3 "],
  ["sup", "²"],
  ["sup", "a"],
  ["sup", ""],
  ["SUP", "12"],
  ["span", "2"],
  ["sup", "1 2"],
  ["sup", "\t2\n"],
  ["sup", "1−2+3"],
]) {
  helperCases.push(C("scriptNumber", [tag, text], scriptNumber(tag, text)));
}
writeJson("helpers.json", { module: "helpers", cases: helperCases });

// ---------------------------------------------------------------------------
// markdown.json (pure markdown/HTML helpers + sanitize schema)
// ---------------------------------------------------------------------------

const markdownCases: Case[] = [];

for (const md of [
  "---\r\nname: skill\r\n---\r\n# Skill\n- [ ] item\n",
  "---\na: 1\n---\nbody",
  "---\na: 1\n...\nbody",
  "\uFEFF---\na: 1\n---\nbody",
  "---\na: 1\n",
  "# A\n---\nb\n---\n",
  "---\na: 1\n----\n",
  "----\na: 1\n---\n",
  "---\n---\n",
  "---\n\n---\n",
  " ---\na: 1\n---\n",
  "---   \na: 1\n---   \nbody",
  "---\na: 1\r\n---\r\nbody",
  "---\na: 1\r---\rbody",
  "text\n---\na: 1\n---\n",
  "---\na: 1\n---",
  "---\na: 1\n--- ",
  "---\na: 1\n---x",
  "---\nname: x\nkey: y\n---\n\n# Head\n",
  "---\na: 1\n---\n---\nb: 2\n---\n",
]) {
  markdownCases.push(C("maskMarkdownFrontmatter", [md], MarkdownFrontmatter.maskMarkdownFrontmatter(md)));
}

const TASK_MD = "- [ ] First\n- [x] Second\n";
for (const [md, start] of [
  [TASK_MD, 0],
  [TASK_MD, 1],
  [TASK_MD, 13],
  [TASK_MD, 14],
  [TASK_MD, 100],
  [TASK_MD, -1],
  ["1. [X] Ordered\n", 0],
  ["1. [X] Ordered\n", 3],
  ["* [ ] star", 0],
  ["+ [x] plus", 0],
  ["> - [ ] quoted", 0],
  ["> - [ ] quoted", 2],
  ["- [ ]\n  Task", 0],
  ["- [ ] Install</br>then run", 0],
  ["  - [ ] indented", 0],
  ["  - [ ] indented", 2],
  ["-  [ ] two spaces", 0],
  ["- [ ]\r\n  Task", 0],
  ["- [X] upper", 0],
  ["-[ ] no space", 0],
  ["- [a] invalid", 0],
  ["", 0],
  ["- [ ]", 0],
] as Array<[string, number]>) {
  markdownCases.push(C("taskListMarkerOffset", [md, start], MarkdownTaskEdits.taskListMarkerOffset(md, start)));
}
for (const [md, offset, checked] of [
  [TASK_MD, 2, true],
  [TASK_MD, 14, false],
  ["1. [X] Ordered\n", 3, false],
  [TASK_MD, 0, true],
  [TASK_MD, 200, true],
  [TASK_MD, 2, false],
  [TASK_MD, 14, true],
  ["- [ ]", 2, true],
  ["- [x]", 2, false],
  ["", 0, true],
  ["- [ ]", -1, true],
  ["- [ ]", 3, true],
  ["- [a]", 2, true],
] as Array<[string, number, boolean]>) {
  markdownCases.push(C("setMarkdownTaskChecked", [md, offset, checked], MarkdownTaskEdits.setMarkdownTaskChecked(md, offset, checked)));
}

for (const source of [
  "[!NOTE]",
  "[!NOTE]\n",
  "[!WARNING]\r\n",
  "[!TIP] rest",
  "[!IMPORTANT]",
  "[!CAUTION]",
  "[!note]",
  "[!Note]",
  "[!UNKNOWN]",
  "[!NOTE] ",
  "x[!NOTE]",
  "",
]) {
  for (const offset of [undefined, 0, 1, 2, 3]) {
    markdownCases.push(C("githubAlertMarkerWrittenAt", [source, offset ?? null], MarkdownGithubAlerts.githubAlertMarkerWrittenAt(source, offset)));
  }
}
markdownCases.push(C("githubAlertMarkerPrefix", [], MarkdownGithubAlerts.GITHUB_ALERT_MARKER_PREFIX.source));
markdownCases.push(C("githubAlertMarker", [], MarkdownGithubAlerts.GITHUB_ALERT_MARKER.source));

const RANGE_SETS: Array<[Array<[number, number]>, number[]]> = [
  [[], [0, 1, 5]],
  [[[0, 5]], [-1, 0, 4, 5, 6]],
  [[[0, 5], [3, 10], [10, 12]], [0, 2, 5, 9, 10, 11, 12]],
  [[[1, 2], [4, 5]], [0, 1, 2, 3, 4, 5]],
  [[[5, 5]], [4, 5, 6]],
  [[[0, 100], [2, 3]], [0, 1, 50, 99, 100]],
];
for (const [ranges, queries] of RANGE_SETS) {
  const lookup = MarkdownRanges.ascendingRangeLookup(ranges);
  markdownCases.push(C("ascendingRangeLookup", [ranges, queries], queries.map((q) => lookup(q))));
}

for (const text of [
  "",
  "plain",
  "# Heading",
  "## Hello, World!",
  "### Café & Crème",
  "#### 日本語の見出し",
  "##### Emoji 🚀 Title",
  "###### a_b-c d",
  "  spaced  heading  ",
  "MiXeD CaSe",
  "Ünïcödé Tëst",
  "A.B.C",
  "a/b\\c",
  "`code` and *bold*",
  "with_underscore and-dash",
  "a  b   c",
  "tab\there",
  "ǅ ǈ ǋ",
  "Σίσυφος",
  "한국어 제목",
  "العربية عنوان",
  "Ελληνικά",
  "x",
  "123",
  "___",
  "---",
  "a\u200db",
  "a\u00a0b",
  "a\u0301b",
  "100% & more",
  "emoji 👨‍👩‍👧‍👦",
]) {
  markdownCases.push(C("githubHeadingSlug", [text], MarkdownStreamBlocks.githubHeadingSlug(text)));
}

const STREAM_TEXTS = [
  "",
  "hello",
  "hello\n",
  "para one\n\npara two",
  "para one\n\npara two\n",
  "# Heading\n\nbody\n",
  "# A\n\n# A\n\n# A-1\n",
  "# Heading 1\n\n## Heading 1\n",
  "```js\ncode\n```\n\npara\n",
  "```js\ncode\n\nstill code\n```\n\nafter\n",
  "~~~\ncode\n~~~\n\nafter",
  "```\nunclosed\n",
  "- item one\n- item two\n\nafter list\n",
  "- item one\n\n- item two\n\npara\n",
  "- item\n  continued\n\npara\n",
  "> quote\n>\n> more\n\nafter\n",
  "> quote\nlazy continuation\n\npara\n",
  "para\nline two\n\nnext\n",
  "para\n\n    indented\n\nnext\n",
  "para\n\n    indented\nnext\n",
  "| a | b |\n| - | - |\n| 1 | 2 |\n\nafter\n",
  "footnote[^1]\n\n[^1]: note\n",
  ":::note\nbody\n:::\n",
  "$$\nx = y\n$$\n\npara\n",
  "\\[\nx\n\\]\n",
  "[ref]: https://example.com\n\npara\n",
  "para\n\n[ref]: https://example.com\n",
  "<div>\nhtml\n</div>\n\npara\n",
  "<div>html</div>\n\npara\n",
  "para <span>inline</span>\n\nnext\n",
  "para <a href=\"x\">link</a>\n\nnext\n",
  "para <a>bare</a>\n\nnext\n",
  "para <a>\n\nnext\n\n</a>\n",
  "para <div>\n\nnext\n",
  "para <span id=\"x\">\n\nnext\n",
  "heading\n===\n\npara\n",
  "heading\n---\n\npara\n",
  "- a\n- b\n\n\n- c\n",
  "para\n\n- a\n- b\n",
  "para\n\n1. a\n2. b\n",
  "para\n\n10) a\n",
  "para\n\n* a\n",
  "para\n\n+ a\n",
  "\uFEFF# heading\n\nbody\n",
  "para\r\nwith crlf\r\n\r\nnext\r\n",
  "a\rb\r\nc",
  "a\n\n\n\nb\n\n\n",
  "\n\nleading blank\n\n",
  "trailing spaces  \n\nnext\n",
  "```\ncode\n``` trailing\n\nnext\n",
  "```a```\n\nnext\n",
  "~~~a~~~\n\nnext\n",
  "> - item\n>   continued\n>\n> after\n\nnext\n",
  "- > quote in item\n\n  more\n\nnext\n",
  "- ```\n  code\n  ```\n\nnext\n",
  "  ```\n  code\n  ```\n\nnext\n",
  "- item\n\n      code\n\nnext\n",
  "para\n\n<!-- comment -->\n\nnext\n",
  "para\n\n<!--\nmultiline\n-->\n\nnext\n",
  "para\n\n<div id=\"x\"></div>\n\nnext\n",
  "para\n\n<span id=\"x\"></span>\n\nnext\n",
  "para\n\n<a id=\"x\"></a>\n\nnext\n",
  "para\n\n<div\nid=\"x\">\n\nnext\n",
  "para\n\n<div id\n= \"x\">\n\nnext\n",
  "# Same\n\n# Same\n",
  "# Same\n\n<div id=\"same\"></div>\n",
  "para\n\n# `code` heading\n",
  "para\n\n# heading with $math$\n",
  "para\n\n# heading with [link]\n",
  "para\n\n# heading with \\*escape\n",
  "para\n\n# heading with &amp;\n",
  "para\n\n# heading: colon\n",
  "para\n\n# heading: \n",
  "para\n\n# heading with _under_\n",
  "para\n\n# heading with ~tilde~\n",
  "para\n\n# heading with !bang!\n",
  "para\n\n# heading with <tag>\n",
  "para\n\n# heading with ]bracket\n",
  "para\n\n- item\n- \n",
  "para\n\n- item\n-\n",
  "para\n\n- item\n- ",
  "para\n\n- item\n-\nnext",
  "a\n\nb\n\nc\n\nd\n",
  "- a\n- b\n  - c\n\nnext\n",
  "1. a\n\n   para in item\n\n2. b\n",
  "> a\n\n> b\n",
  "> a\n\nb\n",
  "    code line\n\nnext\n",
  "para\n    indented continuation\n\nnext\n",
  "para\n\n\tindented code\n\nnext\n",
  "para\n\n```\ncode\n```\n\nnext\n",
];
for (const text of STREAM_TEXTS) {
  const blocks = MarkdownStreamBlocks.splitMarkdownBlocks(text);
  markdownCases.push(C("splitMarkdownBlocks", [text], blocks));
  const split = MarkdownStreamBlocks.splitMarkdownStreamBlocks(text);
  markdownCases.push(
    C(
      "splitMarkdownStreamBlocks",
      [text],
      split === null ? null : { finished: split.finished, finishedLength: split.finishedLength, tail: split.tail },
    ),
  );
}
// Split outputs must reconstruct the input.
for (const text of STREAM_TEXTS) {
  const split = MarkdownStreamBlocks.splitMarkdownStreamBlocks(text);
  if (split !== null) {
    const joined = [...split.finished, split.tail].join("");
    if (joined !== text) throw new Error(`split does not reconstruct: ${JSON.stringify(text)}`);
    const prefix = text.slice(0, split.finishedLength);
    if ([...split.finished].join("") !== prefix) throw new Error(`finishedLength mismatch: ${JSON.stringify(text)}`);
  }
}

// markdownLinks subset + fileLinks subset
for (const value of [
  "",
  "  <https://example.com>  ",
  "<>",
  "<a>",
  "https://example.com",
  "  /path/to/file  ",
  "\t/a\t",
  "a\u00a0",
  " \t\r\n",
  "<a",
  "a>",
  "< /a >",
]) {
  markdownCases.push(C("normalizeMarkdownLinkDestination", [value], MarkdownLinks.normalizeMarkdownLinkDestination(value)));
  markdownCases.push(C("markdownImageSizeKey", [value], MarkdownLinks.markdownImageSizeKey(value)));
  markdownCases.push(C("markdownDestinationHostPath", [value], MarkdownLinks.markdownDestinationHostPath(value)));
}
for (const value of [
  "",
  "a/b?c=1#frag",
  "a/b#frag?notquery",
  "?q=1",
  "#h",
  "path",
  "a?b?c#d#e",
  "https://example.com/a?b#c",
  "%20/%2F",
  "file:///C:/x/y?z#h",
  "file://localhost/tmp/a",
  "file://server/share/a",
  "file:///C%3A/x",
  "C:\\Users\\me\\a.txt",
  "src\\a.ts:3",
  "caf%C3%A9",
  "%E0%A4%A",
  "%2F%2f",
  "100%",
  "a%20b",
  "sandbox:/Users/me/a.ts:3",
  "sandbox:C:\\x\\y.ts#L4",
  "sandbox://host/share",
  "~/a.ts",
  "./a.ts",
  "../a.ts",
  "/a.ts",
  "C:a.ts",
  "a.ts:12:34",
  "a.ts:12-34",
  "a.ts:12–34",
  "a.ts#L12C3-L14C2",
  "a.ts#L12",
  "#L12",
  "x.ts:0",
  "x.ts:1:0",
]) {
  markdownCases.push(C("splitMarkdownLinkSearchAndHash", [value], MarkdownLinks.splitMarkdownLinkSearchAndHash(value)));
  markdownCases.push(C("safeDecodeURIComponent", [value], MarkdownLinks.safeDecodeURIComponent(value)));
  markdownCases.push(C("isRelativeFilePath", [value], MarkdownLinks.isRelativeFilePath(value)));
  markdownCases.push(C("isWindowsDrivePathHref", [value], MarkdownLinks.isWindowsDrivePathHref(value)));
  markdownCases.push(C("viewedImageMarkdownSource", [value], MarkdownLinks.viewedImageMarkdownSource(value)));
  markdownCases.push(C("splitFilePathPosition", [value, ""], FileLinks.splitFilePathPosition(value)));
  markdownCases.push(C("parseFileUrlHref", [value], FileLinks.parseFileUrlHref(value)));
  markdownCases.push(C("markdownDestinationHostPath", [value], MarkdownLinks.markdownDestinationHostPath(value)));
  markdownCases.push(C("markdownImageSizeKey", [value], MarkdownLinks.markdownImageSizeKey(value)));
}
for (const [path, hash] of [
  ["a.ts", "#L12"],
  ["a.ts", "#L12C5"],
  ["a.ts", "#L12C5-L14C2"],
  ["a.ts", "#L12-L14"],
  ["a.ts", "#L12–L14"],
  ["a.ts:5", "#L12"],
  ["a.ts", "#l12"],
  ["a.ts", "#bad"],
  ["a.ts:12", ""],
  ["a.ts:12:34", ""],
  ["a.ts:12-34", ""],
  ["a.ts:12–34", ""],
  ["a.ts:0", ""],
  ["a.ts:0:3", ""],
  ["a.ts:5-3", ""],
  ["a.ts:-1", ""],
]) {
  markdownCases.push(C("splitFilePathPosition", [path, hash], FileLinks.splitFilePathPosition(path, hash)));
  markdownCases.push(C("formatFilePathPosition", [FileLinks.splitFilePathPosition(path, hash)], FileLinks.formatFilePathPosition(FileLinks.splitFilePathPosition(path, hash))));
}
for (const [base, next, sep] of [
  ["/a", "b", "/"],
  ["/a/", "/b", "/"],
  ["/a", "/b", "/"],
  ["", "b", "/"],
  ["C:\\a", "b/c", "\\"],
  ["C:\\a\\", "/b", "\\"],
  ["C:\\a", "\\b", "\\"],
  ["/", "b", "/"],
]) {
  markdownCases.push(C("joinPath", [base, next, sep], FileLinks.joinPath(base, next, sep as any)));
}
for (const [value, root] of [
  [null, null],
  [undefined, null],
  ["", null],
  ["#frag", null],
  ["?q", null],
  ["https://example.com/a.png", null],
  ["http://example.com/a.png", null],
  ["data:image/png;base64,AA", null],
  ["blob:https://x/y", null],
  ["//cdn.example.com/a.png", null],
  ["file:///C:/x/a.png", null],
  ["file:///tmp/a.png", "/workspace"],
  ["/abs/a.png", "/workspace"],
  ["/abs/a.png", null],
  ["/abs/a.png", "C:\\Work"],
  ["C:\\Users\\me\\a.png", null],
  ["C:\\Users\\me\\a.png", "C:\\Users\\me"],
  ["src/a.png", "/workspace"],
  ["src/a.png", "/workspace/"],
  ["src/a.png", null],
  ["../a.png", "/workspace"],
  ["~/a.png", "/workspace"],
  ["src\\a.png", "/workspace"],
  ["src/a.png", "C:\\Workspace"],
  ["src\\a.png", "C:\\Workspace"],
  ["\\\\server\\share\\a.png", "/workspace"],
  ["\\\\server\\share\\a.png", "\\\\server\\share"],
  ["file://server/share/a.png", "/workspace"],
  ["sandbox:/tmp/a.png", "/workspace"],
  ["javascript:alert(1)", null],
  ["mailto:a@b.c", null],
  ["a.png", "C:\\Work\\"],
  ["/tmp/a%20b.png", "/workspace"],
] as Array<[string | null | undefined, string | null]>) {
  markdownCases.push(
    C(
      "classifyMarkdownImageSource",
      [value ?? null, root],
      MarkdownLinks.classifyMarkdownImageSource(value, root),
    ),
  );
}
for (const [source, kind] of [
  [{ _tag: "WorkspaceFile", path: "/a.png" }, null],
  [{ _tag: "WorkspaceFile", path: "/a.png" }, "image"],
  [{ _tag: "WorkspaceFile", path: "/a.png" }, "video"],
  [{ _tag: "Direct", uri: "https://x/a.png" }, null],
  [{ _tag: "Blocked" }, null],
] as Array<[any, any]>) {
  markdownCases.push(
    C("shouldRenderMarkdownImageAsFileLink", [source, kind], MarkdownLinks.shouldRenderMarkdownImageAsFileLink(source, kind)),
  );
}
for (const [header, line] of [
  ["| a | b |", "| - | - |"],
  ["| a | b |", "| --- | :---: |"],
  ["| a | b |", "| --- |"],
  ["a | b", "--- | ---"],
  ["| a |", "| - |"],
  ["|", "| - |"],
  ["| a |", "---"],
  ["| a | b |", "| - | - | extra |"],
  ["| a | b |", "|-|-|"],
  ["| a | b |", "| :-- | --: |"],
  ["| a | b |", "|- | - |"],
  ["a", "---"],
  ["a", ":-:"],
  ["| a\\|b | c |", "| --- | --- |"],
  ["| a | b |", "| --- | --- |  "],
  ["| a | b |", " | --- | --- |"],
  ["| a | b |", "| --- | --- | x"],
  ["| a | b |", "|::|"],
  ["| a | b |", "| -: |"],
  ["x", "|---|"],
]) {
  markdownCases.push(C("isTableDelimiter", [header, line], MarkdownLinks.isTableDelimiter(header, line)));
}
for (const item of [
  ["see /tmp/a.ts here", undefined, false],
  ["see /tmp/a.ts and /home/me/b.md", true, false],
  ["C:\\Users\\me\\a.txt", true, false],
  ["C:\\Users\\me\\a.txt", false, false],
  ["file:///C:/x/a.txt", true, false],
  ["file:///tmp/a.txt", true, false],
  ["plain text", undefined, false],
  ["/api/users.json", undefined, false],
  ["/tmp/a.md, /tmp/b.md", undefined, false],
  ["(/tmp/a.md)", undefined, false],
  ["`/tmp/a.md`", undefined, false],
  ["/tmp/a.ts—the handler", undefined, false],
  ["/tmp/draft—final.md—the latest", undefined, false],
  ["/tmp/plan（中文）.md", undefined, false],
  ["/tmp/a.md…", undefined, false],
  ["/tmp/a.md*.log", undefined, false],
  ["/tmp/a.md*.log", undefined, true],
  ["a /tmp/b.md", undefined, false],
  ["/tmp/a b.md", undefined, false],
  ["/Users/me/Library/Application Support/x", undefined, false],
  ["/tmp/a:12", undefined, false],
  ["/tmp/a.ts#L12", undefined, false],
  ["/tmp/a.ts#L12C3-L14C2", undefined, false],
  ["https://example.com/a.ts", undefined, false],
  ["src/a.ts", undefined, false],
  ["~/.zshrc", undefined, false],
  ["/tmp/....", undefined, false],
  ["/tmp/a,:/x.md", undefined, false],
  ["中文 /tmp/报告.pdf。", undefined, false],
  ["/tmp/a.md—*.log", undefined, false],
  ["/tmp/a.md\u2014b", undefined, false],
  ["/tmp/a.md—b", undefined, false],
  ["/tmp/a.ts:12–34", undefined, false],
  ["/tmp/a.ts:12-34", undefined, false],
  ["/tmp/a.ts:0", undefined, false],
  ["/Applications/Foo.app", undefined, false],
  ["/usr/bin/python3 -m venv", undefined, false],
  ["/tmp/file", undefined, false],
  ["/tmp/Makefile", undefined, false],
  ["/tmp/.gitignore", undefined, false],
  ["/tmp/x.", undefined, false],
  ["//server/share/a.md", undefined, false],
  ["/tmp/a.md, /tmp/b.md", true, false],
  ["/tmp/notes,a:/x.md", undefined, false],
  ["C:/tmp/a.md", true, false],
  ["C:/tmp/a.md", false, false],
  ["/tmp/a.md \\", undefined, false],
  ["/tmp/notes,a:/x.md", undefined, true],
] as Array<[string, boolean | undefined, boolean]>) {
  markdownCases.push(
    C(
      "absoluteFilePathMatches",
      [item[0], item[1] ?? null, item[2]],
      MarkdownLinks.absoluteFilePathMatches(item[0], item[1], item[2]),
    ),
  );
  markdownCases.push(
    C("mayHaveProseFilePath", [item[0], item[1] ?? null], MarkdownLinks.mayHaveProseFilePath(item[0], item[1])),
  );
}
for (const text of ["abc def", "abc中文", "abc，def", "abc؛def", "abc 123", "日本語", "", "a\u00e9", "abc（def）", "abc—def", "abc\u3000def"]) {
  markdownCases.push(C("scriptPunctuationAfterAscii", [text], MarkdownLinks.scriptPunctuationAfterAscii(text)));
}
for (const [code, fileLinkKind] of [
  ["src/a.ts", "default"],
  ["/tmp/a.ts", "default"],
  ["C:\\a.ts", "default"],
  ["C:\\a.ts", "withoutDrives"],
  ["a.ts", "default"],
  ["Makefile", "default"],
  ["/Users/me/My File.md", "default"],
  ["/Users/me/My File.md", "withoutDrives"],
  ["node server.js", "default"],
  ["/tmp/a.md, /tmp/b.md", "default"],
  ["src/a.ts:12", "default"],
  ["src/a.ts#L3", "default"],
  ["a/b.ts", "default"],
  ["/Applications/Foo.app", "default"],
  ["~/a.ts", "default"],
  ["$HOME/.zshrc", "default"],
  ["a%20b/c.ts", "default"],
  ["https://example.com/a.ts", "default"],
  ["a.tsx", "default"],
  ["I/W217:220", "default"],
] as Array<[string, "default" | "withoutDrives"]>) {
  const regex =
    fileLinkKind === "withoutDrives"
      ? MarkdownLinks.inlineCodeFileLinkRegexFor(false)
      : MarkdownLinks.INLINE_CODE_FILE_LINK_REGEX;
  markdownCases.push(C("isInlineCodeFileLink", [code, fileLinkKind], MarkdownLinks.isInlineCodeFileLink(code, regex)));
  markdownCases.push(C("inlineCodeFilePathCandidate", [code], MarkdownLinks.inlineCodeFilePathCandidate(code)));
}
for (const [text, windowsDrivePaths] of [
  ["see /tmp/a.ts", undefined],
  ["C:\\a.ts", true],
  ["C:\\a.ts", false],
  ["no paths", undefined],
  ["| /tmp/a.ts | x |", undefined],
  ["|a|b|\n|-|-|\n|/tmp/a.ts|/tmp/b.ts|", undefined],
] as Array<[string, boolean | undefined]>) {
  markdownCases.push(C("mayHaveProseFilePath", [text, windowsDrivePaths ?? null], MarkdownLinks.mayHaveProseFilePath(text, windowsDrivePaths)));
}

// markdownHast: sanitize schema + image source
const sanitizeSchema = MarkdownHast.CHAT_MARKDOWN_SANITIZE_SCHEMA as any;
markdownCases.push(
  C(
    "chatSanitizeSchema",
    [],
    {
      tagNames: sanitizeSchema.tagNames,
      attributes: sanitizeSchema.attributes,
      protocols: sanitizeSchema.protocols,
      clobber: sanitizeSchema.clobber,
      clobberPrefix: sanitizeSchema.clobberPrefix,
      strip: sanitizeSchema.strip,
    },
  ),
);
for (const [properties, theme] of [
  [{ src: "https://example.com/a.png" }, undefined],
  [{ src: "https://example.com/a.png" }, "dark"],
  [{ src: "a.png", dataLocalSrc: "C:\\Users\\me\\a.png" }, undefined],
  [{ src: "x.png", dataLocalSrc: "C:\\a.png", dataDarkSrc: "dark.png" }, "dark"],
  [{ src: "x.png", dataLocalSrc: "C:\\a.png", dataLightSrc: "light.png" }, "light"],
  [{ dataLocalSrc: "/abs/a.png" }, undefined],
  [{}, undefined],
  [undefined, undefined],
  [{ src: 123 }, undefined],
  [{ src: "  <https://example.com/a.png>  " }, undefined],
  [{ dataDarkSrc: "a.png" }, "light"],
] as Array<[any, any]>) {
  markdownCases.push(C("chatMarkdownImageSource", [properties ?? null, theme ?? null], MarkdownHast.chatMarkdownImageSource(properties, theme)));
}

// htmlRender pure helpers
const HTML_REFS: any[] = [
  { attachmentId: "a1", title: "Page", height: 300 },
  { attachmentId: "a1", title: "Page", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] },
  { attachmentId: "a2", title: "  My Title  ", height: 50 },
  { attachmentId: "a3", title: "", height: 5000 },
  { attachmentId: "", title: "x", height: 300 },
  { attachmentId: "a4", title: "x", height: Number.NaN },
  { attachmentId: "a5", title: "x", height: 300, heights: [] },
  { attachmentId: "a6", title: "x", height: 300, heights: [[728, 400]] },
  { attachmentId: "a7", title: "x", height: 300, heights: [[728, 400], [320, 900]] },
  { attachmentId: "a8", title: "x", height: 300, heights: [[320, 200], [320, 300]] },
  { attachmentId: "a9", title: "x", height: 300, heights: [[0, 200]] },
  { attachmentId: "a10", title: "x", height: 300, heights: [[320, 200], [320, 200]] },
  { attachmentId: "a11", title: "x", height: 300, heights: [[320, 199.6], [728, 500.4]] },
  { attachmentId: "a12", title: "x", height: 300, heights: [[320, 200, 3]] },
  { attachmentId: "a13", title: "x", height: 300, heights: [[320, "200"]] },
  { attachmentId: "a14", title: "x", height: 300, heights: [[320, 200], [728, 500], [1144, 700], [320, 1], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10], [11, 11], [12, 12], [13, 13], [14, 14], [15, 15], [16, 16], [17, 17], [18, 18], [19, 19], [20, 20], [21, 21]] },
  null,
  "str",
  [],
];
for (const value of HTML_REFS) {
  markdownCases.push(C("readHtmlRenderReference", [value], HtmlRender.readHtmlRenderReference(value)));
}
const refPairs: Array<[any, any]> = [
  [HTML_REFS[0], HTML_REFS[0]],
  [HTML_REFS[0], HTML_REFS[1]],
  [HTML_REFS[1], HTML_REFS[1]],
  [{ attachmentId: "a", title: "t", height: 100, heights: [[320, 200]] }, { attachmentId: "a", title: "t", height: 100, heights: [[320, 200]] }],
  [{ attachmentId: "a", title: "t", height: 100, heights: [[320, 200]] }, { attachmentId: "a", title: "t", height: 100 }],
  [{ attachmentId: "a", title: "t", height: 100, heights: [[320, 200], [728, 300]] }, { attachmentId: "a", title: "t", height: 100, heights: [[320, 200], [728, 301]] }],
];
for (const [l, r] of refPairs) {
  markdownCases.push(C("htmlRenderReferencesEqual", [l, r], HtmlRender.htmlRenderReferencesEqual(l, r)));
}
for (const h of [-100, 0, 79.4, 79.5, 80, 80.5, 1999.5, 2000, 2001, 25000, 80.49]) {
  markdownCases.push(C("clampHtmlRenderHeight", [h], HtmlRender.clampHtmlRenderHeight(h)));
  markdownCases.push(C("clampHtmlRenderFitHeight", [h], HtmlRender.clampHtmlRenderFitHeight(h)));
}
for (const [ref, width] of [
  [{ attachmentId: "a", title: "t", height: 300 }, 320],
  [{ attachmentId: "a", title: "t", height: 300 }, 1144],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 320],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 728],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 1144],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 1000],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 100],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[320, 200], [728, 500], [1144, 700]] }, 2000],
  [{ attachmentId: "a", title: "t", height: 600, heights: [[320, 200], [728, 500], [1144, 700]] }, 1144],
  [{ attachmentId: "a", title: "t", height: 50, heights: [[320, 200], [728, 500], [1144, 700]] }, 728],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[728, 400]] }, 320],
  [{ attachmentId: "a", title: "t", height: 300, heights: [[728, 400]] }, 1144],
] as Array<[any, number]>) {
  markdownCases.push(C("htmlRenderFrameHeight", [ref, width], HtmlRender.htmlRenderFrameHeight(ref, width)));
  markdownCases.push(C("htmlRenderFitHeight", [ref, width, null], HtmlRender.htmlRenderFitHeight(ref, width)));
  markdownCases.push(C("htmlRenderFitHeight", [ref, width, 123.4], HtmlRender.htmlRenderFitHeight(ref, width, 123.4)));
}
for (const title of [
  "",
  "Page",
  'a/b\\c:d*e?f"g<h>i|j',
  "  spaced   title  ",
  "line\nbreak",
  "control\u0001char",
  "x".repeat(200),
  "😀 emoji title",
  "a\u0000b",
  "Café & Crème",
  "   ",
  "tab\there",
  "a".repeat(119) + "😀",
  "a".repeat(120) + "b",
]) {
  markdownCases.push(C("htmlRenderFileName", [title], HtmlRender.htmlRenderFileName(title)));
}
markdownCases.push(C("htmlRenderConstants", [], {
  HTML_RENDER_TOOL_NAME: HtmlRender.HTML_RENDER_TOOL_NAME,
  HTML_RENDER_MIN_HEIGHT: HtmlRender.HTML_RENDER_MIN_HEIGHT,
  HTML_RENDER_MAX_HEIGHT: HtmlRender.HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_FIT_HEIGHT: HtmlRender.HTML_RENDER_MAX_FIT_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH: HtmlRender.HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MEASURE_WIDTHS: HtmlRender.HTML_RENDER_MEASURE_WIDTHS,
  HTML_RENDER_COLUMN_WIDTH: HtmlRender.HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_DEFAULT_FONTS: HtmlRender.HTML_RENDER_DEFAULT_FONTS,
  HTML_RENDER_MEASURE_FONTS: HtmlRender.HTML_RENDER_MEASURE_FONTS,
  HTML_RENDER_FULLSCREEN_PARAM: HtmlRender.HTML_RENDER_FULLSCREEN_PARAM,
  HTML_RENDER_THEME_GUIDE: HtmlRender.HTML_RENDER_THEME_GUIDE,
  HTML_RENDER_LAYOUT_GUIDE: HtmlRender.HTML_RENDER_LAYOUT_GUIDE,
}));

writeJson("markdown.json", { module: "markdown", cases: markdownCases });

// ---------------------------------------------------------------------------
// Generated Blood source: full NFKD compatibility decomposition table
// (non-Hangul scalars whose NFKD differs from the scalar; Hangul is algorithmic).
// ---------------------------------------------------------------------------

function bloodString(value: string): string {
  let out = '"';
  for (const char of value) {
    const cp = char.codePointAt(0)!;
    if (char === '"') out += '\\"';
    else if (char === "\\") out += "\\\\";
    else if (char === "$") out += "$$";
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (cp < 0x20 || cp === 0x7f) out += `\\u{${cp.toString(16)}}`;
    else out += char;
  }
  return out + '"';
}

const nfkdArms: string[] = [];
for (let cp = 0; cp <= 0x10ffff; cp += 1) {
  if (cp >= 0xd800 && cp <= 0xdfff) continue;
  if (cp >= 0xac00 && cp <= 0xd7a3) continue;
  const s = String.fromCodePoint(cp);
  const k = s.normalize("NFKD");
  if (k !== s) {
    nfkdArms.push(`        0x${cp.toString(16)}u32 => ${bloodString(k)},`);
  }
}
const nfkdSource = `// Generated by blood/packages/shared/fixtures/generate.mts from Node's String.prototype.normalize("NFKD")
// (Unicode ${process.versions.unicode}). Do not edit by hand.
namespace shared.path_nfkd_data

/// Full NFKD decomposition of a non-Hangul scalar, or "" when it decomposes to itself.
pub fn nfkd(cp: u32) -> str {
    match cp {
${nfkdArms.join("\n")}
        _ => "",
    }
}
`;
writeFileSync(join(here, "..", "src", "path_nfkd_data.blood"), nfkdSource);

console.log("wrote shared fixtures");

