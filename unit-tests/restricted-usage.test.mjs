import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../", import.meta.url));
const eslint = new ESLint({ cwd: root });

const homeLayout = "src/layouts/HomeLayout.astro";
const imageService = "src/config/production-image-service.mjs";
const otherScriptFiles = [
    "src/layouts/Layout.astro",
    "src/components/HomePage.astro",
    "src/components/TagPage.astro",
    "src/components/CodeBlock.astro",
];
const scriptFiles = [homeLayout, ...otherScriptFiles];

const scriptHints = [...scriptFiles, "CSS", "HTML"];
const inlineHints = [homeLayout, "CSS", "HTML"];
const storageHints = [homeLayout, "配色"];
const astroHints = [imageService, "公開"];
const dataBoundaryHints = ["src/data", "src/utils", "src/config", "UI"];
const uiBoundaryHints = ["src/pages", "src/components", "src/layouts"];

const plainScript = `<script>\n    document.title = "example";\n</script>`;
const storageForms = {
    localStorage: "localStorage.clear();\n",
    "window.localStorage": "window.localStorage.clear();\n",
    'window["localStorage"]': 'window["localStorage"].clear();\n',
    "window からの分割代入":
        "const { localStorage: storage } = window;\nstorage.clear();\n",
};
const importForms = {
    "静的 import": (source) =>
        `import value from "${source}";\nconsole.log(value);\n`,
    "副作用 import": (source) => `import "${source}";\n`,
    "import type": (source) =>
        `import type { Value } from "${source}";\nexport type Result = Value;\n`,
    "export ... from": (source) => `export { value } from "${source}";\n`,
    "export * from": (source) => `export * from "${source}";\n`,
    "動的 import()": (source) => `await import("${source}");\n`,
    "テンプレートリテラルの動的 import()": (source) =>
        `await import(\`${source}\`);\n`,
    'import("...") 型': (source) =>
        `export type Result = import("${source}").Value;\n`,
};
const staticImport = importForms["静的 import"];

function astroFile(template, frontmatter = "") {
    return `---\n${frontmatter}---\n\n${template}\n`;
}

function script(code) {
    return `<script>\n${code}</script>`;
}

async function lintErrors(filePath, text) {
    const [result] = await eslint.lintText(text, {
        filePath: path.join(root, filePath),
    });
    assert.ok(result, `${filePath} が ESLint の対象外です`);
    return result.messages
        .filter(({ severity }) => severity === 2)
        .map(({ message }) => message);
}

async function assertForbidden(filePath, text, hints) {
    const errors = await lintErrors(filePath, text);
    assert.notEqual(
        errors.length,
        0,
        `${filePath} で利用制限のエラーが出ません:\n${text}`,
    );
    for (const message of errors) {
        for (const hint of hints) {
            assert.ok(
                message.includes(hint),
                `メッセージに直し方の「${hint}」がありません: ${message}`,
            );
        }
    }
}

async function assertAllowed(filePath, text) {
    assert.deepEqual(await lintErrors(filePath, text), [], text);
}

async function assertReportsEach(filePath, text, hintGroups) {
    const errors = await lintErrors(filePath, text);
    const matches = hintGroups.map((hints) =>
        errors.findIndex((message) =>
            hints.every((hint) => message.includes(hint)),
        ),
    );
    for (const [index, match] of matches.entries()) {
        assert.notEqual(
            match,
            -1,
            `「${hintGroups[index].join("・")}」を含むエラーがありません: ${JSON.stringify(errors, null, 4)}`,
        );
    }
    assert.equal(
        new Set(matches).size,
        hintGroups.length,
        "違反ごとに別のエラーで報告してください",
    );
}

test("制限した機能を使う既存の許可ファイルは lint に成功する", async () => {
    const files = [...scriptFiles, imageService];
    const results = await eslint.lintFiles(files);
    assert.equal(results.length, files.length);
    for (const { filePath, messages } of results) {
        assert.deepEqual(messages, [], filePath);
    }
});

for (const filePath of [
    "src/components/Example.astro",
    "src/layouts/Example.astro",
    "src/pages/example.astro",
    "src/pages/Layout.astro",
    "src/components/nested/HomePage.astro",
    "tests/fixtures/Example.astro",
    "Example.astro",
]) {
    test(`${filePath} の <script> を禁止し、許可ファイルと代わりの書き方を示す`, async () => {
        await assertForbidden(filePath, astroFile(plainScript), scriptHints);
    });
}

test("式の中に書いた <script> も禁止する", async () => {
    await assertForbidden(
        "src/components/Example.astro",
        astroFile(
            `{enabled && ${plainScript}}`,
            'const enabled = Astro.url.pathname === "/";\n',
        ),
        scriptHints,
    );
});

for (const filePath of scriptFiles) {
    test(`${filePath} の <script> は許可する`, async () => {
        await assertAllowed(filePath, astroFile(plainScript));
    });
}

test("<script> 要素ではない <Script> コンポーネントは許可する", async () => {
    await assertAllowed(
        "src/components/Example.astro",
        astroFile("<Script />", 'import Script from "./Script.astro";\n'),
    );
});

const inlineTemplates = {
    "<style is:inline>": astroFile(
        "<style is:inline>\n    p { color: red; }\n</style>",
    ),
    "<Script is:inline />": astroFile(
        "<Script is:inline />",
        'import Script from "./Script.astro";\n',
    ),
};

for (const [name, text] of Object.entries(inlineTemplates)) {
    for (const filePath of [
        "src/components/Example.astro",
        "src/pages/HomeLayout.astro",
        "tests/fixtures/Example.astro",
    ]) {
        test(`${filePath} の ${name} を禁止し、許可ファイルと代わりの書き方を示す`, async () => {
            await assertForbidden(filePath, text, inlineHints);
        });
    }

    test(`${homeLayout} の ${name} は許可する`, async () => {
        await assertAllowed(homeLayout, text);
    });
}

const inlineScript = astroFile(
    '<script is:inline>\n    document.title = "example";\n</script>',
);

for (const filePath of otherScriptFiles) {
    test(`<script> を許可した ${filePath} でも is:inline は禁止する`, async () => {
        await assertForbidden(filePath, inlineScript, inlineHints);
    });

    test(`<script> を許可した ${filePath} でも <script> 内の localStorage は禁止する`, async () => {
        await assertForbidden(
            filePath,
            astroFile(script(storageForms.localStorage)),
            storageHints,
        );
    });
}

test(`${homeLayout} の <script is:inline> は許可する`, async () => {
    await assertAllowed(homeLayout, inlineScript);
});

for (const [form, code] of Object.entries(storageForms)) {
    for (const [place, filePath, text] of [
        [".ts", "src/data/example.ts", code],
        [".mjs", "src/utils/example.mjs", code],
        [
            "frontmatter",
            "src/components/Example.astro",
            astroFile("<div></div>", code),
        ],
        [
            "<script> 内",
            "src/components/HomePage.astro",
            astroFile(script(code)),
        ],
    ]) {
        test(`${filePath}（${place}）の ${form} を禁止し、許可ファイルと代わりの書き方を示す`, async () => {
            await assertForbidden(filePath, text, storageHints);
        });
    }

    test(`${homeLayout} の ${form} は許可する`, async () => {
        await assertAllowed(homeLayout, astroFile(script(code), code));
    });
}

const storageHandler = astroFile(
    '<button onclick="localStorage.clear()">消す</button>',
);

test("イベント属性に書いた localStorage を禁止する", async () => {
    await assertForbidden(
        "src/components/Example.astro",
        storageHandler,
        storageHints,
    );
});

test(`${homeLayout} のイベント属性に書いた localStorage は許可する`, async () => {
    await assertAllowed(homeLayout, storageHandler);
});

test("ブラウザを外から操作する tests/ の localStorage は許可する", async () => {
    await assertAllowed("tests/example.spec.ts", storageForms.localStorage);
});

for (const [form, createCode] of Object.entries(importForms)) {
    test(`Astro 内部への ${form} を禁止し、許可ファイルと代わりの書き方を示す`, async () => {
        await assertForbidden(
            "src/data/example.ts",
            createCode("astro/assets/services/sharp"),
            astroHints,
        );
    });

    test(`Astro の公開入口への ${form} は許可する`, async () => {
        await assertAllowed("src/data/example.ts", createCode("astro/zod"));
    });
}

for (const source of [
    "astro/assets/utils",
    "astro/runtime/server/index.js",
    "astro/app",
    "astro/config/internal",
    "../../node_modules/astro/dist/assets/services/sharp.js",
]) {
    for (const form of ["静的 import", "動的 import()"]) {
        test(`${source} への ${form} を禁止する`, async () => {
            await assertForbidden(
                "src/data/example.ts",
                importForms[form](source),
                astroHints,
            );
        });
    }
}

for (const [filePath, text] of [
    ["src/config/example.mjs", staticImport("astro/app")],
    ["src/pages/production-image-service.mjs", staticImport("astro/app")],
    ["src/pages/example.ts", staticImport("astro/app")],
    [
        "src/components/Example.astro",
        astroFile("<div></div>", staticImport("astro/app")),
    ],
    [homeLayout, astroFile("<div></div>", staticImport("astro/app"))],
    [
        "src/components/HomePage.astro",
        astroFile(script(staticImport("astro/app"))),
    ],
    ["scripts/example.mjs", staticImport("astro/app")],
    ["tests/example.spec.ts", staticImport("astro/app")],
    ["example.config.mjs", staticImport("astro/app")],
]) {
    test(`${filePath} から Astro 内部への import を禁止する`, async () => {
        await assertForbidden(filePath, text, astroHints);
    });
}

for (const form of ["静的 import", "動的 import()"]) {
    test(`${imageService} から Astro 内部への ${form} は許可する`, async () => {
        await assertAllowed(
            imageService,
            importForms[form]("astro/assets/services/sharp"),
        );
    });
}

for (const source of [
    "astro",
    "astro:content",
    "astro:assets",
    "@astrojs/rss",
    "astro-foo/bar",
    ...[
        "client",
        "components",
        "config",
        "container",
        "env",
        "errors",
        "loaders",
        "markdown",
        "middleware",
        "types",
        "zod",
    ].map((entry) => `astro/${entry}`),
]) {
    test(`${source} の import は許可する`, async () => {
        for (const form of ["静的 import", "動的 import()"]) {
            await assertAllowed(
                "src/data/example.ts",
                importForms[form](source),
            );
        }
    });
}

for (const form of ["静的 import", "動的 import()"]) {
    const createCode = importForms[form];
    const violations =
        createCode("../pages/example") +
        createCode("astro/app").replaceAll("value", "internal") +
        storageForms.localStorage;

    test(`データ層の境界違反・Astro 内部の ${form}・localStorage を別々に報告する`, async () => {
        await assertReportsEach("src/data/example.ts", violations, [
            dataBoundaryHints,
            astroHints,
            storageHints,
        ]);
    });

    test(`共有 UI の <script> 内でも境界違反・Astro 内部の ${form}・localStorage を別々に報告する`, async () => {
        await assertReportsEach(
            "src/components/HomePage.astro",
            astroFile(script(violations)),
            [uiBoundaryHints, astroHints, storageHints],
        );
    });

    test(`利用制限の許可ファイルでも境界違反の ${form} は禁止する`, async () => {
        await assertForbidden(
            homeLayout,
            astroFile("<div></div>", createCode("../pages/example")),
            uiBoundaryHints,
        );
        await assertForbidden(
            imageService,
            createCode("../pages/example"),
            dataBoundaryHints,
        );
    });
}

test("Astro 内部を許可したファイルでも localStorage は禁止する", async () => {
    await assertForbidden(
        imageService,
        storageForms.localStorage,
        storageHints,
    );
});
