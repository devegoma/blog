import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rm,
    writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const scriptsDirectory = path.join(root, "scripts");
const astroCli = path.join(root, "node_modules/astro/bin/astro.mjs");
const helperUrl = new URL("../scripts/astro-server.mjs", import.meta.url).href;
const markerName = "ASTRO_SERVER_TEST_ID";
const pageText = "ASTRO_SERVER_TEST_PAGE";
const configLog = "ASTRO_SERVER_TEST_CONFIG_LOADED";
const configFailure = "ASTRO_SERVER_TEST_CONFIG_FAILURE";
const processTests = {
    concurrency: true,
    skip: existsSync("/proc/self/environ")
        ? false
        : "プロセスの確認に /proc が必要です",
};

const configWithGroupMember = `import { spawn } from "node:child_process";
console.log("${configLog}");
spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore" }).unref();
export default {};
`;
const failingConfig = `throw new Error("${configFailure}");\n`;

const loadHelper = () => import(helperUrl);

async function waitFor(check, describeFailure, timeout = 10_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await delay(100);
    }
    assert.fail(await describeFailure());
}

async function markedProcesses(marker) {
    const entry = `${markerName}=${marker}`;
    const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
    const found = await Promise.all(
        pids.map(async (pid) => {
            const environment = await readFile(
                `/proc/${pid}/environ`,
                "utf8",
            ).catch(() => "");
            return environment.split("\0").includes(entry) ? Number(pid) : null;
        }),
    );
    return found.filter((pid) => pid !== null);
}

async function killMarkedProcesses(marker) {
    await waitFor(
        async () => {
            const pids = await markedProcesses(marker);
            for (const pid of pids) {
                try {
                    process.kill(pid, "SIGKILL");
                } catch (error) {
                    if (error.code !== "ESRCH") throw error;
                }
            }
            return pids.length === 0;
        },
        () => "テストが起動したプロセスを後始末できませんでした",
    );
}

function assertNoProcessLeft(marker) {
    return waitFor(
        async () => (await markedProcesses(marker)).length === 0,
        async () =>
            `起動したプロセスが残っています: ${await markedProcesses(marker)}`,
    );
}

function markedEnvironment(t, overrides = {}) {
    const marker = randomUUID();
    t.after(() => killMarkedProcesses(marker));
    return {
        marker,
        env: {
            ...process.env,
            CLAUDECODE: "1",
            [markerName]: marker,
            ...overrides,
        },
    };
}

async function createFixture(t, config = "export default {};\n") {
    const results = path.join(root, "test-results");
    await mkdir(results, { recursive: true });
    const directory = await mkdtemp(path.join(results, "astro-server-"));
    t.after(() =>
        rm(directory, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 100,
        }),
    );
    const page = `<!doctype html><title>${pageText}</title>\n`;
    await mkdir(path.join(directory, "dist"));
    await mkdir(path.join(directory, "src/pages"), { recursive: true });
    await writeFile(
        path.join(directory, "package.json"),
        '{ "private": true, "type": "module" }\n',
    );
    await writeFile(path.join(directory, "astro.config.mjs"), config);
    await writeFile(path.join(directory, "dist/index.html"), page);
    await writeFile(path.join(directory, "src/pages/index.astro"), page);
    return directory;
}

async function findFreePort() {
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const { port } = listener.address();
    listener.close();
    await once(listener, "close");
    return port;
}

function collectOutput(child) {
    const output = { text: "" };
    for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding("utf8").on("data", (chunk) => {
            output.text += chunk;
        });
    }
    return output;
}

async function respondsWithPage(base) {
    try {
        const response = await fetch(base, {
            signal: AbortSignal.timeout(3000),
        });
        return response.ok && (await response.text()).includes(pageText);
    } catch {
        return false;
    }
}

async function startExistingServer(t, command, cwd) {
    const { env } = markedEnvironment(t, {
        [`ASTRO_${command.toUpperCase()}_BACKGROUND`]: "0",
    });
    const port = await findFreePort();
    const child = spawn(
        process.execPath,
        [astroCli, command, "--host", "127.0.0.1", "--port", String(port)],
        { cwd, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const output = collectOutput(child);
    const base = `http://127.0.0.1:${port}`;
    const lockFile = path.join(cwd, `.astro/${command}.json`);
    await waitFor(
        async () => existsSync(lockFile) && (await respondsWithPage(base)),
        () => `既存のサーバーを起動できませんでした:\n${output.text}`,
        30_000,
    );
    assert.equal(JSON.parse(await readFile(lockFile, "utf8")).pid, child.pid);
    return { base, child };
}

async function assertStillRunning({ base, child }) {
    assert.equal(child.exitCode, null, "既存のサーバーが終了しています");
    assert.equal(child.signalCode, null, "既存のサーバーが止められています");
    assert.ok(
        await respondsWithPage(base),
        "既存のサーバーが応答しなくなりました",
    );
}

describe("startAstroServer", processTests, () => {
    for (const command of ["preview", "dev"]) {
        test(`同じ場所で ${command} が起動済みでも、エージェント環境から別のポートで起動し、自分の分だけを止める`, async (t) => {
            const { startAstroServer } = await loadHelper();
            const cwd = await createFixture(t);
            const existing = await startExistingServer(t, command, cwd);
            const { marker, env } = markedEnvironment(t);

            const server = await startAstroServer({ command, cwd, env });

            assert.match(server.base, /^http:\/\/127\.0\.0\.1:\d+$/);
            assert.notEqual(server.base, existing.base);
            assert.ok(await respondsWithPage(server.base));
            assert.ok((await markedProcesses(marker)).includes(server.pid));
            assert.doesNotThrow(
                () => process.kill(-server.pid, 0),
                "pid がプロセスグループのリーダーではありません",
            );

            await server.stop();

            await assertNoProcessLeft(marker);
            assert.equal(await respondsWithPage(server.base), false);
            await assertStillRunning(existing);
        });
    }

    test("リーダーが先に終わっていても、stop が残りのプロセスを止め、2回呼んでも失敗しない", async (t) => {
        const { startAstroServer } = await loadHelper();
        const cwd = await createFixture(t, configWithGroupMember);
        const { marker, env } = markedEnvironment(t);
        const server = await startAstroServer({ command: "preview", cwd, env });

        process.kill(server.pid, "SIGKILL");
        await waitFor(
            async () => !(await markedProcesses(marker)).includes(server.pid),
            () => "リーダーが終了しません",
        );
        assert.notEqual(
            (await markedProcesses(marker)).length,
            0,
            "リーダー以外のプロセスが起動していません",
        );

        await server.stop();
        await server.stop();

        await assertNoProcessLeft(marker);
    });

    test("時間内に準備が終わらないと、出力を含むエラーで失敗し、プロセスを残さない", async (t) => {
        const { startAstroServer } = await loadHelper();
        const cwd = await createFixture(t, configWithGroupMember);
        const { marker, env } = markedEnvironment(t);

        await assert.rejects(
            startAstroServer({
                command: "preview",
                cwd,
                env,
                readyPath: "/not-ready/",
                timeout: 6000,
            }),
            new RegExp(configLog),
        );

        await assertNoProcessLeft(marker);
    });

    test("起動の途中で終了すると、時間切れを待たずに出力を含むエラーで失敗する", async (t) => {
        const { startAstroServer } = await loadHelper();
        const cwd = await createFixture(t, failingConfig);
        const { marker, env } = markedEnvironment(t);
        const startedAt = Date.now();

        await assert.rejects(
            startAstroServer({ command: "preview", cwd, env, timeout: 60_000 }),
            new RegExp(configFailure),
        );

        assert.ok(
            Date.now() - startedAt < 30_000,
            "終了に気づかず時間切れまで待っています",
        );
        await assertNoProcessLeft(marker);
    });

    const callerEndings = {
        例外を投げた: { code: 'throw new Error("CALLER_FAILURE");' },
        "process.exit を呼んだ": { code: "process.exit(3);" },
        "SIGTERM を受けた": { code: "", signal: "SIGTERM" },
        "SIGINT を受けた": { code: "", signal: "SIGINT" },
    };
    for (const [ending, { code, signal }] of Object.entries(callerEndings)) {
        test(`呼び出し側が${ending}とき、サーバーを残さずに失敗として終わる`, async (t) => {
            const cwd = await createFixture(t, configWithGroupMember);
            const { marker, env } = markedEnvironment(t);
            const source = `
                import { startAstroServer } from ${JSON.stringify(helperUrl)};
                const server = await startAstroServer({
                    command: "preview",
                    cwd: ${JSON.stringify(cwd)},
                });
                console.log("READY " + server.pid);
                await new Promise((done) => setTimeout(done, 200));
                ${code}
                setTimeout(() => {}, 60000);
            `;
            const caller = spawn(
                process.execPath,
                ["--input-type=module", "--eval", source],
                { env, stdio: ["ignore", "pipe", "pipe"] },
            );
            const output = collectOutput(caller);
            const closed = once(caller, "close");
            await waitFor(
                () =>
                    /^READY \d+$/m.test(output.text) ||
                    caller.exitCode !== null,
                () => `呼び出し側が準備できません:\n${output.text}`,
                40_000,
            );
            assert.match(output.text, /^READY \d+$/m);
            if (signal) caller.kill(signal);

            const result = await Promise.race([
                closed,
                delay(15_000, null, { ref: false }),
            ]);

            assert.ok(result, `呼び出し側が終了しません:\n${output.text}`);
            assert.notEqual(result[0], 0, output.text);
            await assertNoProcessLeft(marker);
        });
    }

    test("プレビューが起動済みのエージェント環境でも、check-rss.mjs が成功し、起動したプロセスを残さない", async (t) => {
        const existing = await startExistingServer(
            t,
            "preview",
            await createFixture(t),
        );
        const { marker, env } = markedEnvironment(t);
        const check = spawn(
            process.execPath,
            [path.join(scriptsDirectory, "check-rss.mjs")],
            { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
        );
        const output = collectOutput(check);

        const [code] = await once(check, "exit");

        assert.equal(code, 0, output.text);
        await assertNoProcessLeft(marker);
        await assertStillRunning(existing);
    });
});

const allowedLaunchers = [
    "scripts/astro-server.mjs",
    "scripts/run-astro-verification.mjs",
];
const asyncLaunches = ["spawn", "execFile", "exec", "fork"];
const launches = [...asyncLaunches, "spawnSync", "execFileSync", "execSync"];
const astroCliPattern = /astro\/bin\/astro\.mjs/;
const serverCommandPattern =
    /^(?:dev|preview)(?::\w+)?$|\b(?:astro|pnpm) (?:dev|preview)\b/;

function collectNodes(node, matches, found = []) {
    if (matches(node)) found.push(node);
    ts.forEachChild(node, (child) => {
        collectNodes(child, matches, found);
    });
    return found;
}

function launchName({ expression }) {
    if (ts.isIdentifier(expression)) return expression.text;
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
    return "";
}

function literalTexts(node) {
    return collectNodes(node, ts.isStringLiteralLike).map(({ text }) => text);
}

function startsProcess(node) {
    return collectNodes(node, ts.isCallExpression).some((call) =>
        launches.includes(launchName(call)),
    );
}

function findCliNames(source) {
    const declarations = collectNodes(source, ts.isVariableDeclaration).filter(
        ({ initializer }) =>
            initializer &&
            !startsProcess(initializer) &&
            literalTexts(initializer).some((text) =>
                astroCliPattern.test(text),
            ),
    );
    return new Set(declarations.map(({ name }) => name.getText(source)));
}

function findDirectServerLaunches(fileName, code) {
    const source = ts.createSourceFile(
        fileName,
        code,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS,
    );
    const cliNames = findCliNames(source);
    const launchesServer = (call) => {
        const name = launchName(call);
        if (!launches.includes(name)) return false;
        const targets = call.arguments.slice(0, 2);
        const texts = targets.flatMap(literalTexts);
        const usesCli =
            texts.some((text) => astroCliPattern.test(text)) ||
            targets
                .flatMap((node) => collectNodes(node, ts.isIdentifier))
                .some(({ text }) => cliNames.has(text));
        return (
            (usesCli && asyncLaunches.includes(name)) ||
            texts.some((text) => serverCommandPattern.test(text))
        );
    };
    return collectNodes(source, ts.isCallExpression)
        .filter(launchesServer)
        .map((call) => {
            const { line } = source.getLineAndCharacterOfPosition(
                call.getStart(source),
            );
            return `${fileName}:${line + 1}`;
        });
}

test("直接起動の検査は、サーバーの起動を見つけ、ビルドは許す", () => {
    const cli = 'const cli = join(root, "node_modules/astro/bin/astro.mjs");\n';
    const forbidden = [
        `${cli}spawn(process.execPath, [cli, command]);`,
        `${cli}spawnSync(process.execPath, [cli, "preview"]);`,
        'spawn(node, [join(root, "node_modules/astro/bin/astro.mjs"), "dev"]);',
        'childProcess.spawn("pnpm", ["preview:verification"]);',
        'exec("pnpm astro preview");',
    ];
    const allowed = [
        `${cli}spawnSync(process.execPath, [cli, "build"]);`,
        'await startAstroServer({ command: "preview", cwd: fixture });',
        'spawn("tar", ["-xf", archive]);',
    ];
    for (const code of forbidden) {
        assert.equal(
            findDirectServerLaunches("example.mjs", code).length,
            1,
            code,
        );
    }
    for (const code of allowed) {
        assert.deepEqual(
            findDirectServerLaunches("example.mjs", code),
            [],
            code,
        );
    }
});

test("scripts は astro の dev と preview を直接起動しない", async () => {
    const files = (await readdir(scriptsDirectory))
        .filter((file) => file.endsWith(".mjs"))
        .map((file) => `scripts/${file}`)
        .filter((file) => !allowedLaunchers.includes(file));
    assert.notEqual(files.length, 0);
    const violations = await Promise.all(
        files.map(async (file) =>
            findDirectServerLaunches(
                file,
                await readFile(path.join(root, file), "utf8"),
            ),
        ),
    );
    assert.deepEqual(
        violations.flat(),
        [],
        `astro の dev / preview を直接起動しています。代わりに scripts/astro-server.mjs の startAstroServer を使ってください:\n${violations.flat().join("\n")}`,
    );
});

test("Playwright のプレビューは、起動済みのサーバーのロックに影響されない", async () => {
    const { default: config } = await import("../playwright.config.ts");
    assert.match(
        config.webServer.command,
        /(?:^|\s)--ignore-lock(?:\s|$)/,
        "playwright.config.ts の webServer.command に --ignore-lock を付けてください",
    );
});
