import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";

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

function moduleText(code, filePath) {
    return filePath.endsWith(".astro")
        ? `---\n${code}---\n\n<div></div>\n`
        : code;
}

function clientScriptText(code) {
    return `<div></div>\n\n<script>\n${code}</script>\n`;
}

async function lintErrors(filePath, code, createText = moduleText) {
    const text = createText(code, filePath);
    const [result] = await eslint.lintText(text, {
        filePath: path.join(root, filePath),
    });
    assert.ok(result, `${filePath} が ESLint の対象外です`);
    return result.messages
        .filter(({ severity }) => severity === 2)
        .map(({ message }) => message);
}

async function assertForbidden(filePath, code, hints, createText) {
    const errors = await lintErrors(filePath, code, createText);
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

async function assertAllowed(filePath, code, createText) {
    assert.deepEqual(await lintErrors(filePath, code, createText), [], code);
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

const otherSourceForms = {
    'import("...") 型': (source) =>
        `export type Result = import("${source}").Value;\n`,
    "テンプレートリテラルの動的 import()": (source) =>
        `await import(\`${source}\`);\n`,
};
const outsideRepository = `../../../${path.basename(root)}`;
const outsideLabel = "リポジトリの外へ出て戻るパス";
const detoursToPages = [
    ...[
        "../data/../pages/example",
        ".././pages/example",
        "./../pages/example",
        "..//pages/example",
        "../pages/./example",
        "../data/../pages",
        "../../src/data/../pages/example",
        "../../scripts/../src/pages/example",
        "/src/data/../pages/example",
        "/./src/pages/example",
        "/src//pages/example",
    ].map((source) => [source, source]),
    [outsideLabel, `${outsideRepository}/src/pages/example`],
];
const detoursToUtils = [
    ...[
        "../pages/../utils/example",
        "../data/.././utils/example",
        "/src/pages/../utils/example",
    ].map((source) => [source, source]),
    [outsideLabel, `${outsideRepository}/src/utils/example`],
];

for (const { from, file, hints } of layers) {
    const filePath = `src/${from}/${file}`;
    const nestedFilePath = `src/${from}/nested/${file}`;
    const forms = {
        ...importForms,
        ...otherSourceForms,
        ...(file.endsWith(".astro") ? {} : valueExportForms),
    };
    for (const [form, createCode] of Object.entries(forms)) {
        test(`${filePath} から遠回りで src/pages に入る ${form} を禁止し、直し方を示す`, async () => {
            await assertForbidden(
                filePath,
                createCode("../data/../pages/example"),
                hints,
            );
        });

        test(`${filePath} から src/pages を経由して src/utils に入る ${form} は許可する`, async () => {
            await assertAllowed(
                filePath,
                createCode("../pages/../utils/example"),
            );
        });
    }

    for (const form of ["静的 import", "動的 import()"]) {
        const createCode = importForms[form];
        for (const [label, source] of detoursToPages) {
            test(`${filePath} から src/pages に入る ${label} への ${form} を禁止し、直し方を示す`, async () => {
                await assertForbidden(filePath, createCode(source), hints);
            });
        }

        for (const [label, source] of detoursToUtils) {
            test(`${filePath} から src/utils に入る ${label} への ${form} は許可する`, async () => {
                await assertAllowed(filePath, createCode(source));
            });
        }

        test(`${nestedFilePath} から ../../data/../pages/example への ${form} を禁止し、直し方を示す`, async () => {
            await assertForbidden(
                nestedFilePath,
                createCode("../../data/../pages/example"),
                hints,
            );
        });

        test(`${nestedFilePath} から ../pages/example（実体は src/${from}/pages）への ${form} は許可する`, async () => {
            await assertAllowed(nestedFilePath, createCode("../pages/example"));
        });
    }
}

for (const from of dataLayer) {
    for (const [to, file] of Object.entries(uiFiles)) {
        for (const extension of ["ts", "mjs"]) {
            test(`src/${from} の .${extension} から遠回りで src/${to} に入る import を禁止し、直し方を示す`, async () => {
                await assertForbidden(
                    `src/${from}/example.${extension}`,
                    staticImport(`../utils/../${to}/${file}`),
                    dataLayerHints,
                );
            });
        }
    }
}

for (const source of [
    "../pages/../layouts/HomeLayout.astro",
    ".././layouts/HomeLayout.astro",
]) {
    test(`src/components から遠回りの ${source} への import を許可する`, async () => {
        await assertAllowed(
            "src/components/Example.astro",
            staticImport(source),
        );
    });
}

function globCall(globArguments, typeArguments = "") {
    return `const modules = import.meta.glob${typeArguments}(${globArguments});\nconsole.log(modules);\n`;
}

const globsReachingPages = [
    '"../pages/*.astro"',
    "`../pages/*.astro`",
    '["../pages/*.astro"]',
    '["../data/*.ts", "../pages/*.astro"]',
    '["../data/*.ts", `../pages/*.astro`]',
    '["../data/*.ts", "!../pages/*.astro"]',
    '"!../pages/**"',
    '"../pages/*.astro", { eager: true }',
    '"../pages/index.astro"',
    '"../data/../pages/*.astro"',
    '".././pages/*.astro"',
    '"/src/pages/*.astro"',
    '"/src/data/../pages/*.astro"',
    '"../{data,pages}/*"',
    '"{../pages,../data}/*"',
    '"../*/index.astro"',
    '"../p*/*.astro"',
    '"../**/*.astro"',
    '"/src/**/*.astro"',
    '"**/*.astro"',
    '"./*.astro", { base: "../pages" }',
    '"./*.astro", { base: "/src/pages" }',
    '"../pages/*.astro", { base: "../data" }',
];
const globsOutsidePages = [
    '"../data/*.ts"',
    '"/src/data/*.ts"',
    '"./*.astro"',
    '"./**/*.ts"',
    '"../utils/**/*.mjs"',
    '"../{data,utils}/*"',
    '"../*.ts"',
    '["../data/*.ts", "../utils/*.mjs"]',
    '["./*.ts", "!**/*.test.ts"]',
    '["./*.ts", "!../**/*.test.ts"]',
    '"../pages/../data/*.ts"',
    '"./*.ts", { base: "../data" }',
    '"../data/*.ts", { eager: true }',
];

for (const { from, file, hints } of layers) {
    const filePath = `src/${from}/${file}`;
    const nestedFilePath = `src/${from}/nested/${file}`;
    for (const globArguments of globsReachingPages) {
        test(`${filePath} で src/pages を指す import.meta.glob(${globArguments}) を禁止し、直し方を示す`, async () => {
            await assertForbidden(filePath, globCall(globArguments), hints);
        });
    }

    for (const globArguments of globsOutsidePages) {
        test(`${filePath} で src/pages を指さない import.meta.glob(${globArguments}) は許可する`, async () => {
            await assertAllowed(filePath, globCall(globArguments));
        });
    }

    test(`${filePath} で src/pages を指す型引数付きの import.meta.glob を禁止し、直し方を示す`, async () => {
        await assertForbidden(
            filePath,
            globCall('"../pages/*.astro"', "<string>"),
            hints,
        );
    });

    test(`${filePath} で src/pages を指さない型引数付きの import.meta.glob は許可する`, async () => {
        await assertAllowed(filePath, globCall('"../data/*.ts"', "<string>"));
    });

    test(`${nestedFilePath} で import.meta.glob("../../pages/*.astro") を禁止し、直し方を示す`, async () => {
        await assertForbidden(
            nestedFilePath,
            globCall('"../../pages/*.astro"'),
            hints,
        );
    });

    test(`${nestedFilePath} で import.meta.glob("../pages/*.astro")（実体は src/${from}/pages）は許可する`, async () => {
        await assertAllowed(nestedFilePath, globCall('"../pages/*.astro"'));
    });

    test(`${filePath} で import.meta 以外の other.glob("../pages/*.astro") は許可する`, async () => {
        await assertAllowed(
            filePath,
            'const other = { glob: String };\nconsole.log(other.glob("../pages/*.astro"));\n',
        );
    });
}

for (const from of dataLayer) {
    for (const to of ["components", "layouts", "styles"]) {
        test(`src/${from} から src/${to} への import.meta.glob を禁止し、直し方を示す`, async () => {
            await assertForbidden(
                `src/${from}/example.ts`,
                globCall(`"../${to}/*"`),
                dataLayerHints,
            );
        });
    }
}

async function boundaryErrors(filePath, code, hints) {
    const errors = await lintErrors(filePath, code);
    return errors.filter((message) =>
        hints.every((hint) => message.includes(hint)),
    );
}

for (const [source, expectedCount] of [
    ["../data/../pages/example", 1],
    ["../utils/example", 0],
]) {
    test(`src/data/example.ts の import = require("${source}") は境界違反を${expectedCount}件報告する`, async () => {
        const errors = await boundaryErrors(
            "src/data/example.ts",
            `import value = require("${source}");\nconsole.log(value);\n`,
            dataLayerHints,
        );
        assert.equal(errors.length, expectedCount, errors.join("\n"));
    });
}

for (const { from, file, hints } of layers) {
    const filePath = `src/${from}/${file}`;

    test(`${filePath} からクエリ付きの ../pages/index.astro?raw への import を禁止し、直し方を示す`, async () => {
        await assertForbidden(
            filePath,
            staticImport("../pages/index.astro?raw"),
            hints,
        );
    });

    test(`${filePath} からクエリ付きの ../utils/example.ts?raw への import は許可する`, async () => {
        await assertAllowed(filePath, staticImport("../utils/example.ts?raw"));
    });

    test(`${filePath} で配列の import.meta.glob は src/pages を指す要素の数だけエラーを出す`, async () => {
        const code = globCall(
            '["../data/*.ts", "../pages/*.astro", "!../pages/**"]',
        );
        const errors = await lintErrors(filePath, code);
        assert.equal(errors.length, 2, errors.join("\n"));
        await assertForbidden(filePath, code, hints);
    });
}

for (const [filePath, globArguments] of [
    ["src/components/Example.astro", '"../layouts/*.astro"'],
    ["src/layouts/Example.astro", '"../components/*.astro"'],
    ["src/pages/example.astro", '"./**/*.astro"'],
    ["src/pages/example.astro", '"../components/*.astro"'],
    ["src/pages/example.ts", '"../**/*.astro"'],
]) {
    test(`${filePath} で import.meta.glob(${globArguments}) を許可する`, async () => {
        await assertAllowed(filePath, globCall(globArguments));
    });
}

for (const filePath of [
    "src/components/HomePage.astro",
    "src/components/TagPage.astro",
    "src/components/CodeBlock.astro",
    "src/layouts/HomeLayout.astro",
    "src/layouts/Layout.astro",
]) {
    for (const form of ["静的 import", "動的 import()"]) {
        const createCode = importForms[form];
        for (const source of ["../pages/example", "../data/../pages/example"]) {
            test(`${filePath} の <script> から ${source} への ${form} を禁止し、直し方を示す`, async () => {
                await assertForbidden(
                    filePath,
                    createCode(source),
                    sharedUiHints,
                    clientScriptText,
                );
            });
        }

        for (const source of [
            "../utils/example",
            "../pages/../utils/example",
        ]) {
            test(`${filePath} の <script> から ${source} への ${form} は許可する`, async () => {
                await assertAllowed(
                    filePath,
                    createCode(source),
                    clientScriptText,
                );
            });
        }
    }

    test(`${filePath} の <script> で import.meta.glob("../pages/*.astro") を禁止し、直し方を示す`, async () => {
        await assertForbidden(
            filePath,
            globCall('"../pages/*.astro"'),
            sharedUiHints,
            clientScriptText,
        );
    });

    test(`${filePath} の <script> で import.meta.glob("../data/*.ts") は許可する`, async () => {
        await assertAllowed(
            filePath,
            globCall('"../data/*.ts"'),
            clientScriptText,
        );
    });
}

const windowsRoot = "C:\\repo";

async function importRuleWithWindowsPaths() {
    const ruleUrl = new URL(
        "../eslint-rules/import-boundary.mjs?windows-paths",
        import.meta.url,
    ).href;
    const windowsPathUrl = "virtual:windows-path";
    const windowsDirectory = path.win32.join(windowsRoot, "eslint-rules");
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            return context.parentURL === ruleUrl &&
                ["node:path", "path"].includes(specifier)
                ? { url: windowsPathUrl, shortCircuit: true }
                : nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            if (url === windowsPathUrl)
                return {
                    format: "module",
                    source: `import path from "node:path";\nexport default path.win32;\nexport const { ${Object.keys(path.win32).join(", ")} } = path.win32;\n`,
                    shortCircuit: true,
                };
            const loaded = nextLoad(url, context);
            if (url !== ruleUrl) return loaded;
            const source = Buffer.from(loaded.source).toString("utf8");
            return {
                ...loaded,
                source: `import.meta.dirname = ${JSON.stringify(windowsDirectory)};\n${source}`,
            };
        },
    });
    try {
        return (await import(ruleUrl)).importBoundary;
    } finally {
        hooks.deregister();
    }
}

const windowsRule = await importRuleWithWindowsPaths();

async function assertWindowsReports(filePath, code, expectedCount) {
    const physicalFilename = path.win32.join(windowsRoot, filePath);
    const { rules } = await eslint.calculateConfigForFile(
        path.join(root, filePath),
    );
    const [, options] = rules["blog/import-boundary"];
    const rule = {
        meta: windowsRule.meta,
        create: (context) =>
            windowsRule.create(
                Object.create(context, {
                    filename: { value: physicalFilename },
                    physicalFilename: { value: physicalFilename },
                }),
            ),
    };
    const messages = new Linter()
        .verify(
            code,
            {
                files: ["**/*.ts"],
                languageOptions: { parser: tseslint.parser },
                plugins: { windows: { rules: { "import-boundary": rule } } },
                rules: { "windows/import-boundary": ["error", options] },
            },
            { filename: "example.ts" },
        )
        .map(({ message }) => message);
    assert.equal(
        messages.length,
        expectedCount,
        `${physicalFilename} の境界違反は${expectedCount}件のはずが${messages.length}件でした:\n${code}${messages.join("\n")}`,
    );
    assert.deepEqual(messages, Array(expectedCount).fill(options.message));
}

const windowsImportForms = {
    ...importForms,
    ...valueExportForms,
    ...otherSourceForms,
    "import = require()": (source) =>
        `import value = require("${source}");\nconsole.log(value);\n`,
};

for (const { from, file } of layers) {
    const filePath = `src/${from}/${file}`;
    const nestedFilePath = `src/${from}/nested/${file}`;

    for (const [form, createCode] of Object.entries(windowsImportForms)) {
        test(`Windows のパス区切りでも ${filePath} から src/pages への ${form} を禁止し、設定したメッセージを1件出す`, async () => {
            await assertWindowsReports(
                filePath,
                createCode("../pages/index.astro"),
                1,
            );
        });

        test(`Windows のパス区切りでも ${filePath} から src/utils への ${form} は許可する`, async () => {
            await assertWindowsReports(
                filePath,
                createCode("../utils/example"),
                0,
            );
        });
    }

    for (const [importer, source] of [
        [filePath, "../pages"],
        [filePath, "../data/../pages/example"],
        [filePath, ".././pages/example"],
        [filePath, "..//pages/example"],
        [filePath, "../../src/data/../pages/example"],
        [filePath, "/src/pages/example"],
        [filePath, "/src/data/../pages/example"],
        [filePath, "../pages/index.astro?raw"],
        [nestedFilePath, "../../pages/example"],
    ]) {
        test(`Windows のパス区切りでも ${importer} から ${source} への import を禁止し、設定したメッセージを1件出す`, async () => {
            await assertWindowsReports(importer, staticImport(source), 1);
        });
    }

    for (const [importer, source] of [
        [filePath, "../pages/../utils/example"],
        [filePath, "/src/utils/example"],
        [filePath, "/src/pages/../utils/example"],
        [filePath, "../pages-extra/example"],
        [filePath, "/src/pages-extra/example"],
        [filePath, "astro/components"],
        [nestedFilePath, "../pages/example"],
    ]) {
        test(`Windows のパス区切りでも ${importer} から ${source} への import は許可する`, async () => {
            await assertWindowsReports(importer, staticImport(source), 0);
        });
    }

    for (const globArguments of globsReachingPages) {
        test(`Windows のパス区切りでも ${filePath} で src/pages を指す import.meta.glob(${globArguments}) を禁止し、設定したメッセージを1件出す`, async () => {
            await assertWindowsReports(filePath, globCall(globArguments), 1);
        });
    }

    test(`Windows のパス区切りでも ${filePath} で配列の import.meta.glob は src/pages を指す要素の数だけエラーを出す`, async () => {
        await assertWindowsReports(
            filePath,
            globCall('["../data/*.ts", "../pages/*.astro", "!../pages/**"]'),
            2,
        );
    });

    for (const globArguments of [
        ...globsOutsidePages,
        '"../pages-extra/*.astro"',
        '"/src/pages-extra/**/*.astro"',
        '["./*.ts", "!../pages-extra/**"]',
        '"./*.astro", { base: "../pages-extra" }',
        '"../{data,pages-extra}/*"',
    ]) {
        test(`Windows のパス区切りでも ${filePath} で src/pages を指さない import.meta.glob(${globArguments}) は許可する`, async () => {
            await assertWindowsReports(filePath, globCall(globArguments), 0);
        });
    }
}

for (const from of dataLayer) {
    for (const to of ["components", "layouts", "styles"]) {
        test(`Windows のパス区切りでも src/${from} から src/${to} への import と import.meta.glob を禁止し、設定したメッセージを1件ずつ出す`, async () => {
            await assertWindowsReports(
                `src/${from}/example.ts`,
                `${staticImport(`../${to}/${uiFiles[to]}`)}${globCall(`"../${to}/*"`)}`,
                2,
            );
        });
    }
}

test("Windows のパス区切りでも src/components から src/layouts への import と import.meta.glob を許可する", async () => {
    await assertWindowsReports(
        "src/components/Example.astro",
        `${staticImport("../layouts/HomeLayout.astro")}${globCall('"../layouts/*.astro"')}`,
        0,
    );
});
