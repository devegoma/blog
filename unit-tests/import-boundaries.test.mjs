import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../", import.meta.url));
const eslint = new ESLint({ cwd: root });

const dataLayer = ["data", "utils", "config"];
const uiFiles = {
    pages: "index.astro",
    components: "Profile.astro",
    layouts: "Layout.astro",
    styles: "home.css",
};
const dataLayerHints = ["src/data", "src/utils", "src/config", "UI", "import"];
const sharedUiHints = [
    "src/components",
    "src/layouts",
    "src/data",
    "src/utils",
];

const importForms = {
    "静的 import": (source) =>
        `import value from "${source}";\nconsole.log(value);\n`,
    "動的 import()": (source) => `await import("${source}");\n`,
    "副作用 import": (source) => `import "${source}";\n`,
    "import type": (source) =>
        `import type { Value } from "${source}";\nexport type Result = Value;\n`,
    "export type ... from": (source) =>
        `export type { Value } from "${source}";\n`,
};
const valueExportForms = {
    "export ... from": (source) => `export { value } from "${source}";\n`,
    "export * from": (source) => `export * from "${source}";\n`,
};
const staticImport = importForms["静的 import"];

async function lintErrors(filePath, code) {
    const text = filePath.endsWith(".astro")
        ? `---\n${code}---\n\n<div></div>\n`
        : code;
    const [result] = await eslint.lintText(text, {
        filePath: path.join(root, filePath),
    });
    assert.ok(result, `${filePath} が ESLint の対象外です`);
    return result.messages
        .filter(({ severity }) => severity === 2)
        .map(({ message }) => message);
}

async function assertForbidden(filePath, code, hints) {
    const errors = await lintErrors(filePath, code);
    assert.notEqual(
        errors.length,
        0,
        `${filePath} で境界違反のエラーが出ません:\n${code}`,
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

async function assertAllowed(filePath, code) {
    assert.deepEqual(await lintErrors(filePath, code), [], code);
}

for (const from of dataLayer) {
    for (const [to, file] of Object.entries(uiFiles)) {
        for (const extension of ["ts", "mjs"]) {
            test(`src/${from} の .${extension} から src/${to} への import を禁止し、直し方を示す`, async () => {
                await assertForbidden(
                    `src/${from}/example.${extension}`,
                    staticImport(`../${to}/${file}`),
                    dataLayerHints,
                );
            });
        }
    }
}

for (const from of ["components", "layouts"]) {
    test(`src/${from} から src/pages への import を禁止し、直し方を示す`, async () => {
        await assertForbidden(
            `src/${from}/Example.astro`,
            staticImport("../pages/index.astro"),
            sharedUiHints,
        );
    });
}

const layers = [
    { from: "data", file: "example.ts", hints: dataLayerHints },
    { from: "utils", file: "example.ts", hints: dataLayerHints },
    { from: "config", file: "example.ts", hints: dataLayerHints },
    { from: "components", file: "Example.astro", hints: sharedUiHints },
    { from: "layouts", file: "Example.astro", hints: sharedUiHints },
];

for (const { from, file, hints } of layers) {
    const forms = file.endsWith(".astro")
        ? importForms
        : { ...importForms, ...valueExportForms };
    for (const [form, createCode] of Object.entries(forms)) {
        test(`src/${from} から src/pages への ${form} を禁止する`, async () => {
            await assertForbidden(
                `src/${from}/${file}`,
                createCode("../pages/example"),
                hints,
            );
        });

        test(`src/${from} から src/utils への ${form} は許可する`, async () => {
            await assertAllowed(
                `src/${from}/${file}`,
                createCode("../utils/example"),
            );
        });
    }

    for (const [filePath, source] of [
        [`src/${from}/nested/${file}`, "../../pages/example"],
        [`src/${from}/${file}`, "../../src/pages/example"],
        [`src/${from}/${file}`, "/src/pages/example"],
    ]) {
        for (const form of ["静的 import", "動的 import()"]) {
            test(`${filePath} から ${source} への ${form} を禁止する`, async () => {
                await assertForbidden(
                    filePath,
                    importForms[form](source),
                    hints,
                );
            });
        }
    }
}

for (const from of dataLayer) {
    test(`src/${from} から src/styles への副作用 import を禁止する`, async () => {
        await assertForbidden(
            `src/${from}/example.ts`,
            importForms["副作用 import"]("../styles/home.css"),
            dataLayerHints,
        );
    });
}

test("HomePage・TagPage はレイアウトを組み立てる画面単位の部品なので、src/components から src/layouts への import を許可する", async () => {
    for (const file of ["HomePage.astro", "TagPage.astro", "Example.astro"]) {
        await assertAllowed(
            `src/components/${file}`,
            staticImport("../layouts/HomeLayout.astro"),
        );
    }
});

for (const [filePath, source] of [
    ["src/layouts/Example.astro", "../components/Profile.astro"],
    ["src/components/Example.astro", "../data/posts"],
    ["src/components/Example.astro", "../styles/home.css"],
    ["src/data/example.ts", "../utils/post-order.mjs"],
    ["src/data/example.ts", "astro/components"],
    ["src/components/Example.astro", "astro/components"],
    ...["example.astro", "example.ts"].flatMap((file) =>
        [
            "./index.astro",
            "../components/Profile.astro",
            "../layouts/Layout.astro",
            "../styles/home.css",
            "../data/posts",
            "../utils/page-title.mjs",
            "../config/build-target.mjs",
        ].map((source) => [`src/pages/${file}`, source]),
    ),
]) {
    test(`${filePath} から ${source} への import を許可する`, async () => {
        await assertAllowed(filePath, staticImport(source));
    });
}
