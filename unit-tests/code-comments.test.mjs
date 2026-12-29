import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../", import.meta.url));
const eslint = new ESLint({ cwd: root });

const guidance =
    "名前の付け方や関数の分け方で意図を示す。守らせたい決まりなら lint ルールにする";
const forbiddenMarker = "【禁止】";
const protectedFile = "scripts/check-latest-main.mjs";
const protectedComment =
    "// Remote errors can include credential-bearing URLs; only log the decision.";

const lines = (...rows) => `${rows.join("\n")}\n`;

async function lint(filePath, code) {
    const [result] = await eslint.lintText(code, {
        filePath: path.join(root, filePath),
        warnIgnored: true,
    });
    return result?.messages ?? [{ message: "File ignored" }];
}

const commentErrorLines = (messages) =>
    messages
        .filter(
            ({ message, severity }) =>
                severity === 2 && message.includes(guidance),
        )
        .map(({ line }) => line)
        .sort((a, b) => a - b);

async function inspectedCommentErrorLines(filePath, code) {
    const messages = await lint(filePath, code);
    assert.ok(
        !messages.some(({ message }) => message.startsWith("File ignored")),
        `${filePath} が検査対象外です`,
    );
    assert.deepEqual(
        messages.filter(({ fatal }) => fatal).map(({ message }) => message),
        [],
        `${filePath} を解析できません:\n${code}`,
    );
    return commentErrorLines(messages);
}

async function assertMarkedLinesForbidden(filePath, code) {
    const markedLines = code
        .split("\n")
        .flatMap((row, index) =>
            row.includes(forbiddenMarker) ? [index + 1] : [],
        );
    assert.notEqual(markedLines.length, 0, "禁止する行の印がありません");
    assert.deepEqual(
        await inspectedCommentErrorLines(filePath, code),
        markedLines,
        `${filePath} のエラー行が印の行と一致しません:\n${code}`,
    );
}

async function assertForbidden(filePath, code) {
    assert.notEqual(
        (await inspectedCommentErrorLines(filePath, code)).length,
        0,
        `${filePath} で説明コメントのエラーが出ません:\n${code}`,
    );
}

async function assertAllowed(filePath, code) {
    assert.deepEqual(
        await inspectedCommentErrorLines(filePath, code),
        [],
        `${filePath} で許可するコードがエラーになります:\n${code}`,
    );
}

const scriptFiles = [
    "src/data/example.ts",
    "src/utils/nested/example.ts",
    "src/config/example.mjs",
    "scripts/example.mjs",
    "tests/example.spec.ts",
    "unit-tests/example.test.mjs",
    "eslint-rules/example.mjs",
    "eslint.config.mjs",
    "astro.config.mjs",
    "playwright.config.ts",
];

for (const filePath of scriptFiles) {
    test(`${filePath} の // と /* */ を禁止する`, async () => {
        await assertMarkedLinesForbidden(
            filePath,
            lines(
                "// 【禁止】行の説明",
                "export const a = 1; // 【禁止】行末の説明",
                "/* 【禁止】ブロックの説明 */",
                "export const b = /* 【禁止】式の中の説明 */ 2;",
                "/* 【禁止】複数行の",
                " * 説明 */",
                "export const c = 3;",
            ),
        );
    });
}

for (const filePath of ["tsconfig.json", ".vscode/settings.json"]) {
    test(`${filePath} の // と /* */ を禁止する`, async () => {
        await assertMarkedLinesForbidden(
            filePath,
            lines(
                "{",
                "    // 【禁止】行の説明",
                '    "a": "https://example.com", // 【禁止】行末の説明',
                "    /* 【禁止】ブロックの説明 */",
                '    "b": ["src/**/*"]',
                "}",
            ),
        );
    });

    test(`${filePath} のコメントに見える文字列は許可する`, async () => {
        await assertAllowed(
            filePath,
            lines(
                "{",
                '    "include": ["src/**/*", "tests/**/*"],',
                '    "url": "https://example.com/",',
                '    "text": "\\"/* x */ // y"',
                "}",
            ),
        );
    });
}

const forbiddenScripts = {
    "空の catch の中の説明": lines(
        "try {",
        "    await fetch('http://localhost');",
        "} catch {",
        "    /* 【禁止】起動を待つ */",
        "}",
    ),
    "eslint の指示に見せかけた説明": lines("// eslint を使う理由【禁止】"),
    "eslint の指示に見せかけたブロックの説明": lines(
        "/* eslint-config-prettier を使う理由【禁止】 */",
    ),
    "prettier の指示に見せかけた説明": lines(
        "// prettier はここで使わない【禁止】",
    ),
    "TypeScript の指示に見せかけた説明": lines(
        "// ts-expect-error は使わない【禁止】",
    ),
    "reference の指示に見せかけた説明": lines(
        "/// reference を読み込む理由【禁止】",
    ),
};

for (const [name, code] of Object.entries(forbiddenScripts)) {
    test(`${name}を禁止する`, async () => {
        await assertMarkedLinesForbidden("scripts/example.mjs", code);
    });
}

const jsdoc = (...rows) =>
    lines(
        "/**",
        ...rows.map((row) => ` * ${row}`),
        " */",
        "export function example(name) {",
        "    return name;",
        "}",
    );

const forbiddenJsdocs = {
    "説明だけの JSDoc": jsdoc("名前を返す。"),
    "1行の説明だけの JSDoc": lines(
        "/** 既定の名前 */",
        "export const name = 'a';",
    ),
    "前置きの説明文がある JSDoc": jsdoc(
        "名前を返す。",
        "@param {string} name",
        "@returns {string}",
    ),
    "@param の説明文": jsdoc("@param {Date} [now] 省略すると現在時刻"),
    "@param のハイフン付きの説明文": jsdoc("@param {string} name - 表示名"),
    "@param の次の行に続く説明文": jsdoc(
        "@param {string} name",
        "    画面に出す名前",
    ),
    "@returns の説明文": jsdoc("@returns {string} 表示名"),
    "@type の説明文": lines(
        "/** @type {string} 既定の名前 */",
        "export const name = 'a';",
    ),
    入れ子の型の後ろの説明文: jsdoc(
        "@param {{date: string, id: string}} name 比較する記事",
    ),
    "型の無い @param": jsdoc("@param name"),
};

for (const [name, code] of Object.entries(forbiddenJsdocs)) {
    test(`${name}を禁止する`, async () => {
        await assertForbidden("src/utils/example.mjs", code);
    });
}

const allowedScripts = {
    "@param と @returns の型注釈": jsdoc(
        "@param {string} name",
        "@param {Date} [now]",
        "@returns {string}",
    ),
    "@type の型注釈": lines(
        "/** @type {string[]} */",
        "export const names = [];",
    ),
    波括弧が入れ子の型: jsdoc(
        "@param {{date: string, id: string}} a",
        "@param {{outer: {inner: string}}} b",
        '@param {import("astro/zod").z.ZodType<string>} [c]',
    ),
    複数行に渡る型: jsdoc(
        "@param {{",
        "  date: string,",
        "  id: string,",
        "}} name",
        "@returns {string}",
    ),
    "eslint-disable-next-line": lines(
        "// eslint-disable-next-line no-debugger -- 理由",
        "debugger;",
    ),
    "eslint-disable と eslint-enable": lines(
        "/* eslint-disable no-debugger */",
        "debugger;",
        "/* eslint-enable no-debugger */",
    ),
    "prettier-ignore": lines(
        "// prettier-ignore",
        "export const matrix = [1,0];",
    ),
    shebang: lines("#!/usr/bin/env node", "console.log(1);"),
    "/*! */ のライセンス表記": lines("/*! example v1 | MIT */"),
    "@license のライセンス表記": lines("/** @license MIT */"),
    "SPDX-License-Identifier": lines("// SPDX-License-Identifier: MIT"),
    Copyright: lines("// Copyright 2026 devegoma"),
    コメントに見える文字列: lines(
        'export const url = "https://example.com/";',
        'export const block = "/* x */";',
        "export const html = '<!-- x -->';",
        "export const pattern = /https?:\\/\\/[^/*]+/;",
        "export const template = `// x ${url} /* y */`;",
    ),
};

for (const [name, code] of Object.entries(allowedScripts)) {
    test(`${name}は許可する`, async () => {
        await assertAllowed("scripts/example.mjs", code);
    });
}

const allowedTypeScripts = {
    "@ts-expect-error": lines(
        "// @ts-expect-error 型定義が無い",
        'import value from "untyped";',
        "export default value;",
    ),
    "reference types": lines('/// <reference types="astro/client" />'),
};

for (const [name, code] of Object.entries(allowedTypeScripts)) {
    test(`TypeScript の ${name} は許可する`, async () => {
        await assertAllowed("src/example.ts", code);
    });
}

const forbiddenAstro = {
    "frontmatter のコメント": lines(
        "---",
        "// 【禁止】行の説明",
        "const a = 1; /* 【禁止】ブロックの説明 */",
        "---",
        "",
        "<p>{a}</p>",
    ),
    "テンプレートの {/* */}": lines(
        "---",
        "const a = 1;",
        "---",
        "",
        "{/* 【禁止】最上位の説明 */}",
        "<div>",
        "    <p>{/* 【禁止】ネストした説明 */}{a}</p>",
        "</div>",
    ),
    式の中のコメント: lines(
        "---",
        "const items = [1];",
        "---",
        "",
        "<ul>",
        "    {",
        "        // 【禁止】行の説明",
        "        items.map((item) => (",
        "            /* 【禁止】ブロックの説明 */",
        "            <li>{item}</li>",
        "        ))",
        "    }",
        "</ul>",
        '<p class={/* 【禁止】属性の説明 */ "a"}></p>',
    ),
    "<!-- -->": lines(
        "---",
        "const ok = true;",
        "---",
        "",
        "<!-- 【禁止】最上位の説明 -->",
        "<main>",
        "    <div><!-- 【禁止】ネストした説明 --></div>",
        "    {ok && (",
        "        <section>",
        "            <!-- 【禁止】式の中の説明 -->",
        "        </section>",
        "    )}",
        "</main>",
    ),
    "<script> 内のコメント": lines(
        "<script>",
        "    // 【禁止】行の説明",
        "    console.log(1);",
        "    /* 【禁止】ブロックの説明 */",
        "</script>",
    ),
    "<script is:inline> 内のコメント": lines(
        "<script is:inline>",
        "    // 【禁止】行の説明",
        "    console.log(1);",
        "    /* 【禁止】ブロックの説明 */",
        "</script>",
    ),
    "<style> 内の /* */": lines(
        "<p>本文</p>",
        "",
        "<style>",
        "    /* 【禁止】説明 */",
        "    p {",
        "        color: red; /* 【禁止】行末の説明 */",
        "    }",
        "</style>",
    ),
    "指示に見せかけた <!-- -->": lines(
        "<!-- prettier はここで使わない【禁止】 -->",
        "<p>本文</p>",
    ),
};

for (const [name, code] of Object.entries(forbiddenAstro)) {
    test(`.astro の ${name} を禁止する`, async () => {
        await assertMarkedLinesForbidden("src/components/Example.astro", code);
    });
}

const allowedAstro = {
    "frontmatter の型注釈と文字列": lines(
        "---",
        "/** @type {string} */",
        'const url = "https://example.com/";',
        "const html = `<!-- x --> /* y */ // z`;",
        "---",
        "",
        "<p>{url}{html}</p>",
    ),
    "<!-- prettier-ignore -->": lines(
        "<!-- prettier-ignore -->",
        "<p>本文</p>",
    ),
    "本文と属性の URL や記号": lines(
        "<p>https://x/*y*/ // z</p>",
        '<a href="https://example.com/" title="/* x */">{"/* x */ // y"}</a>',
    ),
    "<pre is:raw> の中": lines("<pre is:raw>{/* x */} // y /* z */</pre>"),
    "JSON-LD の文字列": lines(
        '<script type="application/ld+json">',
        '    { "name": "// x", "url": "https://example.com/", "text": "/* y */" }',
        "</script>",
    ),
    "<script> と <style> の文字列": lines(
        "<script>",
        '    console.log("https://example.com/", "/* x */");',
        "</script>",
        "<script is:inline>",
        '    console.log("https://example.com/", "/* x */");',
        "</script>",
        "<style>",
        "    p::before {",
        '        content: "/* x */";',
        "        background: url(https://example.com/a.png);",
        "    }",
        "</style>",
    ),
};

for (const [name, code] of Object.entries(allowedAstro)) {
    test(`.astro の ${name} は許可する`, async () => {
        await assertAllowed("src/components/Example.astro", code);
    });
}

test("CSS の /* */ を個数分、正しい行番号で禁止する", async () => {
    await assertMarkedLinesForbidden(
        "src/styles/example.css",
        lines(
            "/* 【禁止】先頭の説明 */",
            "a {",
            "    color: red; /* 【禁止】行末の説明 */",
            "}",
            "",
            "/* 【禁止】複数行の",
            "   説明 */",
            "b {",
            "    /* 【禁止】宣言の前の説明 */",
            "    color: blue;",
            "}",
            "/* prettier はここで使わない【禁止】 */",
        ),
    );
});

const allowedStyles = {
    "prettier-ignore": lines("/* prettier-ignore */", "a { color: red; }"),
    ライセンス表記: lines(
        "/*! example v1 | MIT */",
        "/* @license MIT */",
        "/* SPDX-License-Identifier: MIT */",
        "/* Copyright 2026 devegoma */",
    ),
    "コメントに見える文字列と URL": lines(
        "a::before {",
        '    content: "/* x */";',
        "    background: url(https://example.com/a.png);",
        "}",
    ),
};

for (const [name, code] of Object.entries(allowedStyles)) {
    test(`CSS の ${name} は許可する`, async () => {
        await assertAllowed("src/styles/example.css", code);
    });
}

test(`${protectedFile} の既存コメントだけは許可する`, async () => {
    const code = await readFile(path.join(root, protectedFile), "utf8");
    assert.ok(code.includes(protectedComment));
    await assertAllowed(protectedFile, code);
});

test(`${protectedFile} の別のコメントは禁止する`, async () => {
    await assertMarkedLinesForbidden(
        protectedFile,
        lines(protectedComment, "// 【禁止】別の説明"),
    );
});

test(`${protectedFile} 以外では同じ文面のコメントも禁止する`, async () => {
    await assertForbidden("scripts/example.mjs", lines(protectedComment));
});

for (const directory of ["docs", "output"]) {
    test(`過去の記録である ${directory}/ の .mjs は対象外にする`, async () => {
        const messages = await lint(
            `${directory}/example.mjs`,
            lines("// 当時の説明"),
        );
        assert.deepEqual(commentErrorLines(messages), []);
    });
}
