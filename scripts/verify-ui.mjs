import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { chromium } from "@playwright/test";
import { build, preview } from "astro";

const root = fileURLToPath(new URL("../", import.meta.url));
const host = "127.0.0.1";
const viewports = [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
];
const themes = ["light", "dark"];
const navigationTimeout = 30_000;
const assetsTimeout = 10_000;

export const defaultOutputDirectory = path.join(root, "verify-ui-results");

export const screens = [
    {
        name: "home",
        label: "ホーム",
        path: "/",
        source: "src/pages/index.astro",
        expectedStatus: 200,
    },
    {
        name: "archive",
        label: "月別アーカイブ",
        path: "/archives/2026-10/",
        source: "src/pages/archives/[month].astro",
        expectedStatus: 200,
    },
    {
        name: "article",
        label: "記事詳細",
        path: "/posts/automation/",
        source: "src/pages/posts/[...id].astro",
        expectedStatus: 200,
    },
    {
        name: "article-sample",
        label: "記事詳細（表示例）",
        path: "/posts/sample/",
        source: "src/pages/posts/[...id].astro",
        expectedStatus: 200,
    },
    {
        name: "tags",
        label: "タグ一覧",
        path: "/tags/",
        source: "src/pages/tags/index.astro",
        expectedStatus: 200,
    },
    {
        name: "tag",
        label: "タグ別一覧",
        path: "/tags/astro/",
        source: "src/pages/tags/[tag]/[...page].astro",
        expectedStatus: 200,
    },
    {
        name: "about",
        label: "プロフィール",
        path: "/about/",
        source: "src/pages/about.astro",
        expectedStatus: 200,
    },
    {
        name: "not-found",
        label: "404",
        path: "/missing-page/",
        source: "src/pages/404.astro",
        expectedStatus: 404,
    },
];

export const uncapturedRoutes = [
    {
        source: "src/pages/page/[page].astro",
        reason: "検証用サンプルの記事が 10 件以下のため、ホームのページ送りが生成されない",
    },
];

function firstLine(error) {
    const message = error instanceof Error ? error.message : String(error);
    return stripVTControlCharacters(message).split("\n")[0];
}

function watchErrors(page) {
    const errors = [];
    page.on("console", (message) => {
        if (message.type() !== "error") return;
        errors.push({ text: message.text(), url: message.location().url });
    });
    page.on("pageerror", (error) => {
        errors.push({ text: String(error), url: "" });
    });
    return errors;
}

function isExpectedDocumentError({ text, url }, response, expectedStatus) {
    return (
        expectedStatus >= 400 &&
        response?.status() === expectedStatus &&
        url === response.url() &&
        text.startsWith("Failed to load resource")
    );
}

async function loadAssets(page) {
    await page.evaluate(() => {
        for (const image of document.images) image.loading = "eager";
    });
    await page.waitForFunction(
        async () => {
            await document.fonts.ready;
            await Promise.all(
                [...document.images].map((image) =>
                    image.decode().catch(() => {}),
                ),
            );
            return true;
        },
        undefined,
        { timeout: assetsTimeout },
    );
}

function measureOverflow(page) {
    return page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth - clientWidth;
    });
}

async function inspectPage(page, screen, url, screenshotFile) {
    const errors = watchErrors(page);
    const failures = [];
    const attempt = async (description, action) => {
        try {
            return await action();
        } catch (error) {
            failures.push(`${description}: ${firstLine(error)}`);
            return null;
        }
    };

    const response = await attempt("ページを開けません", () =>
        page.goto(url, { timeout: navigationTimeout }),
    );
    let overflow = null;
    let captured = null;
    if (response) {
        await attempt("画像とフォントの読み込みが終わりません", () =>
            loadAssets(page),
        );
        overflow = await attempt("はみ出しを測れません", () =>
            measureOverflow(page),
        );
        captured = await attempt("スクリーンショットを撮れません", () =>
            page.screenshot({
                path: screenshotFile,
                fullPage: true,
                animations: "disabled",
            }),
        );
    }

    const status = response?.status() ?? null;
    const consoleErrors = errors
        .filter(
            (error) =>
                !isExpectedDocumentError(
                    error,
                    response,
                    screen.expectedStatus,
                ),
        )
        .map(({ text, url }) => (url ? `${text} (${url})` : text));
    if (status !== null && status !== screen.expectedStatus) {
        failures.push(
            `HTTP ステータスが ${status} です（期待値 ${screen.expectedStatus}）`,
        );
    }
    if (consoleErrors.length > 0) {
        failures.push(`コンソールエラーが ${consoleErrors.length} 件あります`);
    }
    if (overflow > 0) failures.push(`横に ${overflow}px はみ出しています`);

    return {
        status,
        consoleErrors,
        overflow,
        screenshot: captured && path.basename(screenshotFile),
        failures,
    };
}

async function captureScreen(browser, combination, baseUrl, outputDirectory) {
    const { screen, viewport, theme } = combination;
    const screenshotFile = path.join(
        outputDirectory,
        `${screen.name}-${viewport.width}-${theme}.png`,
    );
    let context;
    let inspection;
    try {
        context = await browser.newContext({ viewport, colorScheme: theme });
        inspection = await inspectPage(
            await context.newPage(),
            screen,
            new URL(screen.path, baseUrl).href,
            screenshotFile,
        );
    } catch (error) {
        inspection = {
            status: null,
            consoleErrors: [],
            overflow: null,
            screenshot: null,
            failures: [`確認を続けられません: ${firstLine(error)}`],
        };
    } finally {
        await context?.close().catch(() => {});
    }
    return {
        name: screen.name,
        label: screen.label,
        path: screen.path,
        expectedStatus: screen.expectedStatus,
        viewport,
        theme,
        ok: inspection.failures.length === 0,
        ...inspection,
    };
}

async function captureScreens(screens, baseUrl, outputDirectory) {
    const combinations = screens.flatMap((screen) =>
        viewports.flatMap((viewport) =>
            themes.map((theme) => ({ screen, viewport, theme })),
        ),
    );
    const browser = await chromium.launch();
    try {
        const results = [];
        for (const combination of combinations) {
            const result = await captureScreen(
                browser,
                combination,
                baseUrl,
                outputDirectory,
            );
            printResult(result);
            results.push(result);
        }
        return results;
    } finally {
        await browser.close();
    }
}

const formatOverflow = (overflow) =>
    overflow === null ? "-" : `${overflow}px`;

function printResult(result) {
    console.log(
        [
            result.ok ? "成功" : "失敗",
            result.label,
            result.path,
            `${result.viewport.width}px`,
            result.theme,
            `HTTP ${result.status ?? "-"}`,
            `コンソールエラー ${result.consoleErrors.length} 件`,
            `はみ出し ${formatOverflow(result.overflow)}`,
        ].join(" | "),
    );
    for (const detail of [...result.failures, ...result.consoleErrors]) {
        console.log(`    ${detail}`);
    }
}

function tableCell(text) {
    return text.replace(/\s+/g, " ").replace(/[\\`|<]/g, "\\$&");
}

function tableRow(cells) {
    return `| ${cells.join(" | ")} |`;
}

function createSummary({ generatedAt, ok, results, uncapturedRoutes }) {
    const failed = results.filter((result) => !result.ok).length;
    const headings = [
        "ページ",
        "幅",
        "配色",
        "結果",
        "ステータス",
        "コンソールエラー",
        "はみ出し",
        "スクリーンショット",
    ];
    return [
        "# 画面の確認結果",
        "",
        `- 結果: ${ok ? "成功" : "失敗"}（${results.length} 件中 ${failed} 件が失敗）`,
        `- 生成時刻: ${generatedAt}`,
        "",
        tableRow(headings),
        tableRow(headings.map(() => "---")),
        ...results.map((result) =>
            tableRow([
                tableCell(`${result.label} ${result.path}`),
                `${result.viewport.width}px`,
                result.theme,
                result.ok
                    ? "成功"
                    : `失敗: ${result.failures.map(tableCell).join("<br>")}`,
                String(result.status ?? "-"),
                result.consoleErrors.map(tableCell).join("<br>") || "なし",
                formatOverflow(result.overflow),
                result.screenshot
                    ? `[${result.screenshot}](${result.screenshot})`
                    : "なし",
            ]),
        ),
        "",
        "## 撮影しない画面",
        "",
        ...uncapturedRoutes.map(
            ({ source, reason }) => `- \`${source}\`: ${reason}`,
        ),
        "",
    ].join("\n");
}

async function writeReport(results, outputDirectory) {
    const report = {
        generatedAt: new Date().toISOString(),
        ok: results.every((result) => result.ok),
        results,
        uncapturedRoutes,
    };
    const summaryFile = path.join(outputDirectory, "summary.md");
    await writeFile(
        path.join(outputDirectory, "results.json"),
        `${JSON.stringify(report, null, 4)}\n`,
    );
    await writeFile(summaryFile, createSummary(report));
    const failed = results.filter((result) => !result.ok).length;
    console.log(
        `${results.length} 件中 ${failed} 件が失敗しました。一覧: ${summaryFile}`,
    );
    return report;
}

export async function runUiVerification({
    build,
    startPreview,
    screens,
    outputDirectory,
}) {
    try {
        await rm(outputDirectory, { recursive: true, force: true });
        await mkdir(outputDirectory, { recursive: true });
        await build();
        const server = await startPreview();
        try {
            const results = await captureScreens(
                screens,
                server.url,
                outputDirectory,
            );
            const report = await writeReport(results, outputDirectory);
            return report.ok ? 0 : 1;
        } finally {
            await server.stop();
        }
    } catch (error) {
        console.error("画面の確認を完了できませんでした。", error);
        return 1;
    }
}

async function buildVerificationSite() {
    console.log("検証用ビルドを実行します。");
    await build({ root, logLevel: "warn" });
}

async function startVerificationPreview() {
    const server = await preview({
        root,
        logLevel: "warn",
        server: { host, port: 0 },
    });
    const url = `http://${host}:${server.port}`;
    console.log(`プレビューを起動しました: ${url}`);
    return { url, stop: () => server.stop() };
}

if (import.meta.main) {
    process.env.BLOG_BUILD_TARGET = "verification";
    process.exit(
        await runUiVerification({
            build: buildVerificationSite,
            startPreview: startVerificationPreview,
            screens,
            outputDirectory: defaultOutputDirectory,
        }),
    );
}
