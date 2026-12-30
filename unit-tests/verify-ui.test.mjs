import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const stale = "前回の実行結果";
const reportFiles = ["results.json", "summary.md"];
const combinations = ["1280-dark", "1280-light", "390-dark", "390-light"];
const white = [255, 255, 255];
const black = [0, 0, 0];
const red = [255, 0, 0];

const temporaryDirectories = [];
after(() =>
    Promise.all(
        temporaryDirectories.map((directory) =>
            rm(directory, { recursive: true, force: true }),
        ),
    ),
);

const loadVerifier = () => import("../scripts/verify-ui.mjs");

function once(run) {
    let result;
    return () => (result ??= run());
}

async function temporaryDirectory() {
    const directory = await mkdtemp(path.join(tmpdir(), "verify-ui-"));
    temporaryDirectories.push(directory);
    return directory;
}

async function directoryWithStaleResults() {
    const directory = await temporaryDirectory();
    await mkdir(path.join(directory, "old"));
    for (const file of [...reportFiles, "old/extra.png"]) {
        await writeFile(path.join(directory, file), stale);
    }
    return directory;
}

async function exists(file) {
    return access(file).then(
        () => true,
        () => false,
    );
}

function html(body) {
    return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>stub</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; background: #fff; }
img { display: block; }
@media (prefers-color-scheme: dark) { body { background: #000; } }
</style>
</head>
<body><div style="height: 50px"></div>${body}</body>
</html>`;
}

function screen(name, { expectedStatus = 200 } = {}) {
    return {
        name,
        label: `画面「${name}」`,
        path: `/${name}/`,
        source: `src/pages/${name}.astro`,
        expectedStatus,
    };
}

function createStub(pages) {
    const events = [];
    const requests = [];
    const server = createServer(async (request, response) => {
        const { pathname } = new URL(request.url, "http://stub.invalid");
        requests.push(pathname);
        events.push("request");
        response.setHeader("cache-control", "no-store");
        if (pathname === "/lazy.svg") {
            await delay(300);
            response.setHeader("content-type", "image/svg+xml");
            response.end(
                '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#f00"/></svg>',
            );
            return;
        }
        const page = pages[pathname];
        if (page?.disconnect) {
            request.socket.destroy();
            return;
        }
        response.statusCode = page ? (page.status ?? 200) : 404;
        response.setHeader("content-type", "text/html; charset=utf-8");
        response.end(html(page?.body ?? "<p>見つかりません</p>"));
    });
    return {
        events,
        requests,
        build: async () => {
            await delay(20);
            events.push("build");
        },
        startPreview: async () => {
            events.push("startPreview");
            await new Promise((resolve) =>
                server.listen(0, "127.0.0.1", resolve),
            );
            return {
                url: `http://127.0.0.1:${server.address().port}`,
                stop: async () => {
                    events.push("stop");
                    server.closeAllConnections();
                    await new Promise((resolve) => server.close(resolve));
                },
            };
        },
    };
}

async function verify(screens, pages, outputDirectory) {
    const { runUiVerification } = await loadVerifier();
    const { build, startPreview, events, requests } = createStub(pages);
    const exitCode = await runUiVerification({
        build,
        startPreview,
        screens,
        outputDirectory,
    });
    const [report, summary] = await Promise.all(
        reportFiles.map((file) =>
            readFile(path.join(outputDirectory, file), "utf8"),
        ),
    );
    return {
        exitCode,
        events,
        requests,
        outputDirectory,
        screens,
        report: JSON.parse(report),
        summary,
    };
}

const runPassing = once(async () =>
    verify(
        [
            screen("home"),
            screen("about"),
            screen("not-found", { expectedStatus: 404 }),
        ],
        {
            "/home/": {
                body: '<script>console.log("log"); console.warn("warn");</script><div style="height: 8000px"></div><img src="/lazy.svg" loading="lazy" width="100" height="100" alt="">',
            },
            "/about/": { body: "<p>プロフィール</p>" },
        },
        await directoryWithStaleResults(),
    ),
);

const runFailing = once(async () =>
    verify(
        [
            screen("before"),
            screen("server-error"),
            screen("found-unexpectedly", { expectedStatus: 404 }),
            screen("console-error"),
            screen("exception"),
            screen("broken-image"),
            screen("wide"),
            screen("disconnected"),
            screen("not-found", { expectedStatus: 404 }),
            screen("not-found-broken", { expectedStatus: 404 }),
            screen("after"),
        ],
        {
            "/before/": { body: "<p>正常</p>" },
            "/server-error/": { status: 500, body: "<p>エラー</p>" },
            "/found-unexpectedly/": { body: "<p>表示できた</p>" },
            "/console-error/": {
                body: '<script>if (matchMedia("(prefers-color-scheme: dark)").matches) console.error("stub-console-error");</script>',
            },
            "/exception/": {
                body: '<script>throw new Error("stub-exception");</script>',
            },
            "/broken-image/": { body: '<img src="/missing.png" alt="">' },
            "/wide/": { body: '<div style="width: 800px">幅</div>' },
            "/disconnected/": { disconnect: true },
            "/not-found-broken/": {
                status: 404,
                body: '<img src="/missing.png" alt="">',
            },
            "/after/": { body: "<p>正常</p>" },
        },
        path.join(await temporaryDirectory(), "nested", "results"),
    ),
);

const rowsOf = ({ report }, name) =>
    report.results.filter((row) => row.name === name);
const combinationOf = ({ viewport, theme }) => `${viewport.width}-${theme}`;
const describeRow = (row) => JSON.stringify(row, null, 2);

function assertFourRowsPerScreen({ report, screens }) {
    assert.equal(report.results.length, screens.length * 4);
    for (const { name, label, path: pagePath, expectedStatus } of screens) {
        const rows = rowsOf({ report }, name);
        assert.deepEqual(rows.map(combinationOf).sort(), combinations, name);
        for (const row of rows) {
            assert.equal(row.label, label);
            assert.equal(row.path, pagePath);
            assert.equal(row.expectedStatus, expectedStatus);
            assert.ok(row.viewport.height > 0);
        }
    }
}

function assertPassed(row) {
    assert.equal(row.ok, true, describeRow(row));
    assert.deepEqual(row.failures, [], describeRow(row));
    assert.deepEqual(row.consoleErrors, [], describeRow(row));
    assert.equal(row.overflow, 0, describeRow(row));
    assert.equal(row.status, row.expectedStatus, describeRow(row));
}

function assertFailed(row) {
    assert.equal(row.ok, false, describeRow(row));
    assert.notEqual(row.failures.length, 0, describeRow(row));
    for (const failure of row.failures) assert.equal(typeof failure, "string");
}

function assertStoppedOnceAtEnd({ events }) {
    assert.equal(events.filter((event) => event === "stop").length, 1);
    assert.equal(events.at(-1), "stop");
}

async function inspectScreenshots({ report, outputDirectory }) {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const inspected = [];
        for (const row of report.results) {
            const png = await readFile(
                path.join(outputDirectory, row.screenshot),
            );
            const image = await page.evaluate(async (base64) => {
                const image = new Image();
                image.src = `data:image/png;base64,${base64}`;
                await image.decode();
                const { naturalWidth: width, naturalHeight: height } = image;
                const pixel = (x, y) => {
                    const canvas = document.createElement("canvas");
                    canvas.width = 1;
                    canvas.height = 1;
                    const context = canvas.getContext("2d");
                    context.drawImage(image, -x, -y);
                    return [...context.getImageData(0, 0, 1, 1).data].slice(
                        0,
                        3,
                    );
                };
                return {
                    width,
                    height,
                    top: pixel(10, 10),
                    bottom: pixel(50, height - 50),
                };
            }, png.toString("base64"));
            inspected.push({ row, png, image });
        }
        return inspected;
    } finally {
        await browser.close();
    }
}

const inspectPassing = once(async () => inspectScreenshots(await runPassing()));

test("全画面が正常なら 0 を返し、画面ごとに 2 つの幅と 2 つの配色の結果を出す", async () => {
    const run = await runPassing();
    assert.equal(run.exitCode, 0, describeRow(run.report));
    assert.equal(run.report.ok, true);
    assertFourRowsPerScreen(run);
    run.report.results.forEach(assertPassed);
    assert.equal(
        new Date(run.report.generatedAt).toISOString(),
        run.report.generatedAt,
    );
});

test("期待どおりの 404 画面は、文書自身の 404 をコンソールエラーに数えない", async () => {
    const rows = rowsOf(await runPassing(), "not-found");
    assert.equal(rows.length, 4);
    for (const row of rows) {
        assert.equal(row.status, 404);
        assertPassed(row);
    }
});

test("ビルド、プレビュー起動、撮影、停止の順に 1 回ずつ実行する", async () => {
    const run = await runPassing();
    assert.deepEqual(
        run.events.filter((event) => event !== "request"),
        ["build", "startPreview", "stop"],
    );
    assertStoppedOnceAtEnd(run);
});

test("スクリーンショットは指定の幅でページ全体を写し、配色を反映する", async () => {
    const inspected = await inspectPassing();
    assert.equal(
        new Set(inspected.map(({ row }) => row.screenshot)).size,
        inspected.length,
    );
    for (const { row, image } of inspected) {
        assert.equal(path.isAbsolute(row.screenshot), false);
        assert.equal(image.width, row.viewport.width, describeRow(row));
        assert.deepEqual(
            image.top,
            row.theme === "dark" ? black : white,
            describeRow(row),
        );
        if (row.name === "home") {
            assert.ok(image.height > 8000, `高さが ${image.height}px です`);
        }
    }
    for (const { row, png } of inspected) {
        const other = inspected.find(
            (candidate) =>
                candidate.row.name === row.name &&
                candidate.row.viewport.width === row.viewport.width &&
                candidate.row.theme !== row.theme,
        );
        assert.equal(png.equals(other.png), false, describeRow(row));
    }
});

test("画面外の遅延画像を読み込んでから撮る", async () => {
    const { requests } = await runPassing();
    assert.ok(requests.includes("/lazy.svg"), "遅延画像が要求されていません");
    const home = (await inspectPassing()).filter(
        ({ row }) => row.name === "home",
    );
    assert.equal(home.length, 4);
    for (const { row, image } of home) {
        assert.deepEqual(image.bottom, red, describeRow(row));
    }
});

test("前回の結果を消してから書き出す", async () => {
    const { outputDirectory, summary } = await runPassing();
    assert.equal(
        await exists(path.join(outputDirectory, "old/extra.png")),
        false,
    );
    assert.equal(summary.includes(stale), false);
});

test("summary.md に各ページの名前とスクリーンショットの場所を載せる", async () => {
    const { summary, report } = await runPassing();
    assert.notEqual(report.results.length, 0);
    for (const { label, screenshot } of report.results) {
        assert.ok(summary.includes(label), `${label} がありません`);
        assert.ok(summary.includes(screenshot), `${screenshot} がありません`);
    }
});

test("results.json に撮影しない画面とその理由を載せる", async () => {
    const { uncapturedRoutes } = await loadVerifier();
    const { report } = await runPassing();
    assert.deepEqual(report.uncapturedRoutes, uncapturedRoutes);
});

test("失敗があれば 0 以外を返し、残りの画面も確認してから 1 回だけ停止する", async () => {
    const run = await runFailing();
    assert.ok(Number.isInteger(run.exitCode));
    assert.notEqual(run.exitCode, 0);
    assert.equal(run.report.ok, false);
    assertFourRowsPerScreen(run);
    assertStoppedOnceAtEnd(run);
    for (const { label } of run.screens) {
        assert.ok(run.summary.includes(label), `${label} がありません`);
    }
});

test("ほかの画面が失敗しても、正常な画面は成功のままにする", async () => {
    const run = await runFailing();
    for (const name of ["before", "not-found", "after"]) {
        const rows = rowsOf(run, name);
        assert.equal(rows.length, 4);
        rows.forEach(assertPassed);
    }
});

for (const [name, status] of [
    ["server-error", 500],
    ["found-unexpectedly", 200],
]) {
    test(`想定外の HTTP ステータスを失敗にする: ${name}`, async () => {
        const rows = rowsOf(await runFailing(), name);
        assert.equal(rows.length, 4);
        for (const row of rows) {
            assert.equal(row.status, status);
            assertFailed(row);
        }
    });
}

test("console.error を、出力した配色の行だけで失敗にする", async () => {
    const rows = rowsOf(await runFailing(), "console-error");
    assert.equal(rows.length, 4);
    for (const row of rows) {
        if (row.theme === "light") {
            assertPassed(row);
            continue;
        }
        assertFailed(row);
        assert.ok(
            row.consoleErrors.some((text) =>
                text.includes("stub-console-error"),
            ),
            describeRow(row),
        );
    }
});

test("捕まらなかった例外を失敗にする", async () => {
    const rows = rowsOf(await runFailing(), "exception");
    assert.equal(rows.length, 4);
    for (const row of rows) {
        assertFailed(row);
        assert.ok(
            row.consoleErrors.some((text) => text.includes("stub-exception")),
            describeRow(row),
        );
    }
});

for (const [name, status] of [
    ["broken-image", 200],
    ["not-found-broken", 404],
]) {
    test(`読み込めない画像を失敗にする: ${name}`, async () => {
        const rows = rowsOf(await runFailing(), name);
        assert.equal(rows.length, 4);
        for (const row of rows) {
            assert.equal(row.status, status);
            assertFailed(row);
            assert.notEqual(row.consoleErrors.length, 0, describeRow(row));
        }
    });
}

test("横スクロールのはみ出しを、はみ出した幅の行だけで失敗にする", async () => {
    const rows = rowsOf(await runFailing(), "wide");
    assert.equal(rows.length, 4);
    for (const row of rows) {
        if (row.viewport.width === 1280) {
            assertPassed(row);
            continue;
        }
        assert.equal(row.overflow, 410, describeRow(row));
        assertFailed(row);
    }
});

test("接続が切れて開けないページを、その行の失敗にする", async () => {
    const rows = rowsOf(await runFailing(), "disconnected");
    assert.equal(rows.length, 4);
    for (const row of rows) {
        assert.equal(row.status, null, describeRow(row));
        assertFailed(row);
    }
});

for (const failingStep of ["build", "startPreview"]) {
    test(`${failingStep} が失敗したら 1 を返し、前回の結果を残さない`, async () => {
        const { runUiVerification } = await loadVerifier();
        const outputDirectory = await directoryWithStaleResults();
        const calls = [];
        const step = (name) => async () => {
            calls.push(name);
            if (name === failingStep) throw new Error(`${name} failed`);
        };
        const exitCode = await runUiVerification({
            build: step("build"),
            startPreview: step("startPreview"),
            screens: [screen("home")],
            outputDirectory,
        });
        assert.equal(exitCode, 1);
        assert.deepEqual(
            calls,
            failingStep === "build" ? ["build"] : ["build", "startPreview"],
        );
        for (const file of [...reportFiles, "old/extra.png"]) {
            const text = await readFile(
                path.join(outputDirectory, file),
                "utf8",
            ).catch(() => "");
            assert.equal(text.includes(stale), false, `${file} が古いままです`);
        }
    });
}

test("src/pages の全 .astro を、撮影する画面か撮影しない画面のどちらかに載せる", async () => {
    const { screens, uncapturedRoutes } = await loadVerifier();
    const pagesDirectory = path.join(root, "src/pages");
    const pages = (await readdir(pagesDirectory, { recursive: true }))
        .filter((file) => file.endsWith(".astro"))
        .map((file) => `src/pages/${file.split(path.sep).join("/")}`);
    const captured = new Set(screens.map(({ source }) => source));
    const uncaptured = new Set(uncapturedRoutes.map(({ source }) => source));
    const listed = [...captured, ...uncaptured];

    assert.deepEqual(
        pages.filter((page) => !listed.includes(page)),
        [],
        "確認対象に無いページがあります。scripts/verify-ui.mjs の screens に追加してください。撮影できない場合は uncapturedRoutes に理由を付けて追加してください。",
    );
    assert.deepEqual(
        listed.filter((source) => !pages.includes(source)),
        [],
        "存在しないページが載っています。scripts/verify-ui.mjs の screens か uncapturedRoutes から取り除いてください。",
    );
    assert.deepEqual(
        [...captured].filter((source) => uncaptured.has(source)),
        [],
        "同じページが両方に載っています。scripts/verify-ui.mjs の screens か uncapturedRoutes の片方だけに載せてください。",
    );
});

test("主要な画面を撮影対象にし、404 画面だけ 404 を期待する", async () => {
    const { screens } = await loadVerifier();
    const sources = screens.map(({ source }) => source);
    for (const source of [
        "src/pages/index.astro",
        "src/pages/archives/[month].astro",
        "src/pages/posts/[...id].astro",
        "src/pages/tags/index.astro",
        "src/pages/tags/[tag]/[...page].astro",
        "src/pages/about.astro",
        "src/pages/404.astro",
    ]) {
        assert.ok(sources.includes(source), `${source} がありません`);
    }
    for (const { name, label, path: pagePath, ...rest } of screens) {
        assert.ok(name.trim());
        assert.ok(label.trim(), name);
        assert.ok(pagePath.startsWith("/"), name);
        assert.equal(
            rest.expectedStatus,
            rest.source === "src/pages/404.astro" ? 404 : 200,
            name,
        );
    }
    assert.equal(
        new Set(screens.map(({ name }) => name)).size,
        screens.length,
        "name が重複しています",
    );
});

test("撮影しない画面には理由を書く", async () => {
    const { uncapturedRoutes } = await loadVerifier();
    for (const { source, reason } of uncapturedRoutes) {
        assert.ok(reason?.trim(), `${source} の reason がありません`);
    }
});

test("pnpm verify:ui で検証用 CLI を実行する", async () => {
    const { scripts } = JSON.parse(
        await readFile(path.join(root, "package.json"), "utf8"),
    );
    assert.equal(scripts["verify:ui"], "node scripts/verify-ui.mjs");
});

test("既定の出力先は Git 管理外の verify-ui-results/ にする", async () => {
    const { defaultOutputDirectory } = await loadVerifier();
    assert.equal(
        path.resolve(defaultOutputDirectory),
        path.join(root, "verify-ui-results"),
    );
    assert.ok(path.isAbsolute(defaultOutputDirectory));
    for (const file of [...reportFiles, "home.png"]) {
        const { status } = spawnSync(
            "git",
            [
                "check-ignore",
                "--quiet",
                path.join(defaultOutputDirectory, file),
            ],
            { cwd: root },
        );
        assert.equal(status, 0, `${file} が .gitignore の対象外です`);
    }
});
