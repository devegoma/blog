import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { screens } from "../scripts/verify-ui.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const script = path.join(project, "scripts/check-feature-map.mjs");
const featureMap = readFileSync(path.join(project, "CLAUDE.md"), "utf8");
const heading = "## 機能マップ（画面 → ファイル）";

function temporaryDirectory(t) {
    const root = mkdtempSync(path.join(tmpdir(), "feature-map-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

function run(args, cwd) {
    return spawnSync(process.execPath, [script, ...args], {
        cwd,
        encoding: "utf8",
    });
}

function runMap(t, content) {
    const root = temporaryDirectory(t);
    const map = path.join(root, "map.md");
    writeFileSync(map, content);
    return run([map], root);
}

function runSection(t, ...lines) {
    return runMap(t, [heading, "", ...lines, ""].join("\n"));
}

function hasNumber(text, number) {
    return new RegExp(`(?<!\\d)${number}(?!\\d)`).test(text);
}

function assertAccepted(result, count) {
    assert.equal(result.status, 0, result.stderr);
    assert(
        hasNumber(result.stdout, count),
        `stdout に件数 ${count} がありません:\n${result.stdout}`,
    );
}

function assertRejected(result, missing) {
    assert.equal(result.status, 1, result.stderr + result.stdout);
    for (const [notation, line] of missing)
        assert(
            result.stderr
                .split("\n")
                .some(
                    (text) =>
                        text.includes(notation) &&
                        hasNumber(text.replaceAll(notation, ""), line),
                ),
            `stderr に ${notation} と行番号 ${line} を示す行がありません:\n${result.stderr}`,
        );
    assert.match(result.stderr, /ルートからの完全なパス/);
}

function readOperationRows() {
    const lines = featureMap.split("\n");
    const start = lines.findIndex((line) => /^\|\s*操作\s*\|/.test(line));
    assert.notEqual(start, -1, "「操作」で始まる表がありません");
    const table = lines.slice(start);
    const end = table.findIndex((line) => !line.startsWith("|"));
    const [columns, , ...rows] = table
        .slice(0, end === -1 ? undefined : end)
        .map((line) =>
            line
                .split("|")
                .slice(1, -1)
                .map((cell) => cell.trim()),
        );
    return rows.map((cells) =>
        Object.fromEntries(
            columns.map((column, index) => [column, cells[index]]),
        ),
    );
}

test("今の機能マップは別の作業ディレクトリから引数なしで検査しても成功する", (t) => {
    const result = run([], temporaryDirectory(t));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /[1-9]\d*/);
});

test("今の機能マップに存在しないパスを足すと、パスと行番号を示して失敗する", (t) => {
    const missing = "src/components/Missing.astro";
    const lines = featureMap.split("\n");
    const index = lines.findIndex((line) => line.startsWith("## 機能マップ"));
    assert.notEqual(index, -1, "機能マップの節がありません");
    lines.splice(index + 1, 0, "", `- \`${missing}\``);
    assertRejected(runMap(t, lines.join("\n")), [[missing, index + 3]]);
});

test("URL、存在するファイルとディレクトリ、撮る画面の名前を受け入れ、パスだけを数える", (t) => {
    const names = screens.map(({ name }) => `\`${name}\``).join("、");
    const result = runSection(
        t,
        "| URL | パス | 画面 |",
        "| --- | --- | --- |",
        `| \`/page/<n>/\` | \`src/pages/index.astro\`、\`public/images/\` | ${names} |`,
        "",
        "### 角括弧を含むパス",
        "",
        "- `src/pages/archives/[month].astro`",
        "- `src/pages/posts/[...id].astro`",
    );
    assertAccepted(result, 4);
});

test("見つからない表記をすべて、それぞれの行番号と直し方を付けて示す", (t) => {
    const result = runSection(
        t,
        "- `src/pages/index.astro`、`home.css`",
        "",
        "### 小見出しの中",
        "",
        "| 部品 | 画面 |",
        "| --- | --- |",
        "| `SiteHeader` | `unknown-screen` |",
        "| `src/pages/archives/[year].astro` | `home` |",
    );
    assertRejected(result, [
        ["home.css", 3],
        ["SiteHeader", 9],
        ["unknown-screen", 9],
        ["src/pages/archives/[year].astro", 10],
    ]);
});

test("リポジトリの外に出るパスは、実在しても失敗する", (t) => {
    const outside = path
        .relative(project, temporaryDirectory(t))
        .split(path.sep)
        .join("/");
    assert(outside.startsWith("../"));
    const result = runSection(t, `- \`package.json\`、\`${outside}\``);
    assertRejected(result, [[outside, 3]]);
});

test("機能マップの節の外にある表記は検査しない", (t) => {
    const result = runMap(
        t,
        [
            "## 前の節",
            "`missing-before.ts`",
            heading,
            "`package.json`",
            "## 次の節",
            "`missing-after.ts`",
            "### 次の節の小見出し",
            "`missing-later.ts`",
        ].join("\n"),
    );
    assertAccepted(result, 1);
});

for (const [name, content] of [
    ["機能マップの節が無い", "## 別の節\n\n`package.json`\n"],
    ["節にパスが1件も無い", `${heading}\n\n\`/about/\`、\`about\`\n`],
]) {
    test(`${name}ときは検査の空振りとして失敗する`, (t) => {
        const result = runMap(t, content);
        assert.equal(result.status, 1, result.stderr + result.stdout);
        assert.match(result.stderr, /機能マップ/);
    });
}

test("pnpm testから機能マップの検査を呼び出す", () => {
    const { scripts } = JSON.parse(
        readFileSync(path.join(project, "package.json"), "utf8"),
    );
    assert.equal(
        scripts["test:feature-map"],
        "node scripts/check-feature-map.mjs",
    );
    assert.match(scripts.test, /pnpm test:feature-map(?![\w:-])/);
});

for (const operation of [
    "配色切替",
    "月別一覧の並べ替え",
    "タグの折りたたみ",
    "コードのコピー",
    "目次の追従",
]) {
    test(`機能マップに「${operation}」の確かめるテスト、撮る画面、操作後の状態を書く`, () => {
        const row = readOperationRows().find((candidate) =>
            candidate["操作"].startsWith(operation),
        );
        assert(row, `${operation} の行がありません`);
        assert.match(row["確かめるテスト"], /`tests\/[^`]+\.spec\.ts`/);
        assert(row["関係するファイル"], "関係するファイルが空です");
        assert(row["撮る画面"], "撮る画面が空です");
        assert(row["操作後の状態"], "操作後の状態が空です");
    });
}

test("先頭に / を付けたリポジトリ内パスの誤記は、URL とみなさず失敗する", (t) => {
    const result = runSection(
        t,
        "- `/src/styles/missing.css`、`/src/styles/home.css`、`src/pages/index.astro`",
    );
    assertRejected(result, [
        ["/src/styles/missing.css", 3],
        ["/src/styles/home.css", 3],
    ]);
});

test("先頭が / の URL は、リポジトリ直下のディレクトリ名で始まらなければ検査しない", (t) => {
    const result = runSection(
        t,
        "- `/page/<n>/`、`/about/`、`src/styles/home.css`",
    );
    assertAccepted(result, 1);
});

test("読者の操作の「関係するファイル」の列が空なら、行番号と操作名を示して失敗する", (t) => {
    const result = runSection(
        t,
        "`src/pages/index.astro`",
        "",
        "### 読者の操作",
        "",
        "| 操作 | 関係するファイル | 確かめるテスト |",
        "| --- | --- | --- |",
        "| 配色切替 | `src/styles/home.css` | `tests/home.spec.ts` |",
        "| コードのコピー |  | `tests/article.spec.ts` |",
    );
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stderr, /関係するファイル/);
    assert(
        result.stderr
            .split("\n")
            .some(
                (text) =>
                    text.includes("コードのコピー") && hasNumber(text, 10),
            ),
        result.stderr,
    );
});
