import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

const loadChecker = () => import("../scripts/screenshot-paths.mjs");

async function findViolations(root) {
    const { findOutputPaths, listScreenshotSources } = await loadChecker();
    return listScreenshotSources(root).flatMap((file) =>
        findOutputPaths(readFileSync(path.join(root, file), "utf8"), file).map(
            ({ line, text }) => `${file}:${line}: ${text}`,
        ),
    );
}

function createProject(t, files) {
    const root = mkdtempSync(path.join(tmpdir(), "screenshot-paths-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [name, content] of Object.entries(files)) {
        const file = path.join(root, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content);
    }
    return root;
}

test("Playwright の spec・補助ファイル・設定は Git 追跡中の output/ に保存しない", async () => {
    const { listScreenshotSources } = await loadChecker();
    const sources = listScreenshotSources(repositoryRoot);
    assert.ok(
        sources.some((name) => /^tests\/.*\.spec\.ts$/.test(name)),
        "検査対象に tests/ の *.spec.ts がありません",
    );
    assert.ok(
        sources.includes("playwright.config.ts"),
        "検査対象に playwright.config.ts がありません",
    );

    const violations = await findViolations(repositoryRoot);
    assert.equal(
        violations.length,
        0,
        `output/ ではなく test-results/screenshots/ に保存してください:\n${violations.join("\n")}`,
    );
});

const violationExamples = [
    ["二重引用符", 'const file = "output/a.png";'],
    ["一重引用符", "const file = 'output/a.png';"],
    ["式の無いテンプレート", "const file = `output/a.png`;"],
    ["式を含むテンプレート", "const file = `output/${name}.png`;"],
    ["./ で始まる文字列", 'const file = "./output/a.png";'],
    ["./ で始まるテンプレート", "const file = `./output/${name}.png`;"],
    ["../ で始まる文字列", 'const file = "../output/a.png";'],
    ["../ を重ねた文字列", 'const file = "../../output/a.png";'],
    ["./ と ../ を重ねた文字列", 'const file = "./../output/a.png";'],
    [
        "screenshot の path",
        'await page.screenshot({ path: "output/playwright/a.png" });',
    ],
    ["式の直後の /output/", "const file = `${root}/output/a.png`;"],
    ["2つ目の式の直後の /output/", "const file = `${a}${b}/output/${c}.png`;"],
    ["path.join", 'path.join("output", "a.png");'],
    ["path.join の一重引用符", "path.join('output', name);"],
    ["path.join のテンプレート", "path.join(`output`, name);"],
    ["path.join の ./output", 'path.join("./output", name);'],
    ["path.join の . の後", 'path.join(".", "output", name);'],
    [
        "path.join の .. の後",
        'path.join(import.meta.dirname, "..", "output", name);',
    ],
    ["path.join の関数の後", 'path.join(process.cwd(), "output");'],
    ["path.join の変数の後", 'path.join(root, "output", "a.png");'],
    ["path.resolve", 'path.resolve("output", "a.png");'],
    ["path.resolve の変数の後", 'path.resolve(root, "output", "a.png");'],
    ["path.posix.join", 'path.posix.join("output", "a.png");'],
    ["join の直接呼び出し", 'join("output", "a.png");'],
    ["resolve の直接呼び出し", 'resolve(root, "output", "a.png");'],
    ["mkdir", 'await mkdir("output", { recursive: true });'],
    ["mkdirSync", 'mkdirSync("output");'],
    ["mkdirSync の ./output", 'mkdirSync("./output");'],
    ["fs.mkdir", 'await fs.mkdir("output");'],
    ["fs.mkdirSync", 'fs.mkdirSync("output");'],
    ["outputDir", 'export default { outputDir: "output" };'],
    ["outputDir の ./output", 'export default { outputDir: "./output" };'],
    ["path プロパティ", 'const options = { path: "output" };'],
    ["dir プロパティ", 'const options = { dir: "output" };'],
];

for (const [name, source] of violationExamples) {
    test(`output/ への保存を検出する: ${name}`, async () => {
        const { findOutputPaths } = await loadChecker();
        assert.deepEqual(findOutputPaths(source, "tests/example.ts"), [
            { line: 1, text: source },
        ]);
    });
}

const allowedExamples = [
    [
        "test-results/screenshots/ の文字列",
        'const file = "test-results/screenshots/a.png";',
    ],
    [
        "test-results/screenshots/ のテンプレート",
        "const file = `test-results/screenshots/${name}.png`;",
    ],
    [
        "test-results/screenshots/ の path.join",
        'path.join("test-results", "screenshots", name);',
    ],
    [
        "test-results/screenshots/ の path.resolve",
        'path.resolve(root, "test-results", "screenshots", name);',
    ],
    [
        "test-results/screenshots の mkdir",
        'mkdirSync("test-results/screenshots", { recursive: true });',
    ],
    [
        "別ディレクトリの下の output（path.join）",
        'path.join("test-results", "output", "a.png");',
    ],
    [
        "変数と別ディレクトリの下の output（path.join）",
        'path.join(root, "test-results", "output", "a.png");',
    ],
    [
        "別ディレクトリの下の output（文字列）",
        'const file = "test-results/output/a.png";',
    ],
    [
        "別ディレクトリの下の output（テンプレート）",
        "const file = `${root}/test-results/output/a.png`;",
    ],
    ["別の outputDir", 'export default { outputDir: "./notes/daily" };'],
    [
        "名前が output で始まる別ディレクトリ",
        'const file = "output-old/a.png";',
    ],
    [
        "名前が output で始まる別ディレクトリ（path.join）",
        'path.join("output-old", "a.png");',
    ],
    ["画面の文言", 'page.getByText("output");'],
    ["配列の join", '["a", "output"].join("/");'],
    ["行コメント", '// path.join("output", "a.png")'],
    ["ブロックコメント", '/* "output/a.png" */'],
    ["testInfo.outputPath", 'testInfo.outputPath("a.png");'],
];

for (const [name, source] of allowedExamples) {
    test(`output/ への保存とみなさない: ${name}`, async () => {
        const { findOutputPaths } = await loadChecker();
        assert.deepEqual(findOutputPaths(source, "tests/example.ts"), []);
    });
}

test("複数行の path.join は output を書いた行を示す", async () => {
    const { findOutputPaths } = await loadChecker();
    const source = [
        "const file = path.join(",
        "    root,",
        '    "output",',
        '    "a.png",',
        ");",
    ].join("\n");
    assert.deepEqual(findOutputPaths(source, "tests/example.ts"), [
        { line: 3, text: '"output",' },
    ]);
});

test("違反は1行につき1件を行順に示す", async () => {
    const { findOutputPaths } = await loadChecker();
    const source = [
        'const pair = ["output/a.png", "output/b.png"];',
        'const allowed = "test-results/screenshots/a.png";',
        '    const file = path.join("output", "c.png");',
        "const last = `output/${name}.png`;",
    ].join("\n");
    assert.deepEqual(findOutputPaths(source, "tests/example.ts"), [
        { line: 1, text: 'const pair = ["output/a.png", "output/b.png"];' },
        { line: 3, text: 'const file = path.join("output", "c.png");' },
        { line: 4, text: "const last = `output/${name}.png`;" },
    ]);
});

test("tests/ の補助ファイルと playwright.config.ts を検査対象にし、フィクスチャと画像を除く", async (t) => {
    const { listScreenshotSources } = await loadChecker();
    const included = [
        "playwright.config.ts",
        "tests/fixtures-helper.ts",
        "tests/helpers/a.tsx",
        "tests/helpers/b.mts",
        "tests/helpers/c.cts",
        "tests/helpers/d.js",
        "tests/helpers/deep/capture.mjs",
        "tests/helpers/e.jsx",
        "tests/helpers/f.cjs",
        "tests/home.spec.ts",
    ];
    const excluded = [
        "src/page.ts",
        "tests/fixtures/content/posts/sample.mdx",
        "tests/fixtures/data.ts",
        "tests/helpers/image.png",
        "tests/notes.mdx",
    ];
    const root = createProject(
        t,
        Object.fromEntries(
            [...included, ...excluded].map((name) => [name, ""]),
        ),
    );
    assert.deepEqual(listScreenshotSources(root), included.toSorted());
});

test("playwright.config.ts が無くても tests/ を検査対象にする", async (t) => {
    const { listScreenshotSources } = await loadChecker();
    const root = createProject(t, { "tests/home.spec.ts": "" });
    assert.deepEqual(listScreenshotSources(root), ["tests/home.spec.ts"]);
});

test("補助ファイルと playwright.config.ts の違反を見つけ、フィクスチャの本文は誤検出しない", async (t) => {
    const root = createProject(t, {
        "playwright.config.ts":
            'export default {\n    outputDir: "output",\n};\n',
        "tests/fixtures/content/posts/sample.mdx":
            '保存先は "output/a.png" です。\n',
        "tests/helpers/capture.ts":
            'import path from "node:path";\n\nexport const file = path.join("output", "a.png");\n',
        "tests/home.spec.ts":
            'const file = "test-results/screenshots/home.png";\n',
    });
    assert.deepEqual(await findViolations(root), [
        'playwright.config.ts:2: outputDir: "output",',
        'tests/helpers/capture.ts:3: export const file = path.join("output", "a.png");',
    ]);
});
