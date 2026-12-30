import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(
    new URL("../node_modules/astro/bin/astro.mjs", import.meta.url),
);
const supportsProcessGroups = process.platform !== "win32";
const endingSignals = ["SIGINT", "SIGTERM", "SIGHUP"];
const pollInterval = 100;
const requestTimeout = 3000;
const terminateTimeout = 5000;
const killTimeout = 5000;
const outputTimeout = 1000;

export async function startAstroServer({
    command,
    cwd,
    args = [],
    env = process.env,
    readyPath = "/",
    timeout = 30000,
}) {
    const port = await findFreePort();
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(
        process.execPath,
        [
            cli,
            command,
            "--host",
            "127.0.0.1",
            "--port",
            String(port),
            "--ignore-lock",
            ...args,
        ],
        {
            cwd,
            env,
            detached: supportsProcessGroups,
            stdio: ["ignore", "pipe", "pipe"],
        },
    );
    const output = collectOutput(child);
    const stop = createStop(child);

    try {
        await waitUntilReady(child, new URL(readyPath, base), timeout);
    } catch (error) {
        await stop();
        await Promise.race([
            output.finished,
            delay(outputTimeout, null, { ref: false }),
        ]);
        throw new Error(
            `astro ${command} を起動できませんでした: ${error.message}\n${output.text}`,
            { cause: error },
        );
    }
    return { base, pid: child.pid, stop };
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
    const output = {
        text: "",
        finished: new Promise((done) => child.once("close", done)),
    };
    for (const stream of [child.stdout, child.stderr])
        stream.setEncoding("utf8").on("data", (chunk) => {
            output.text += chunk;
        });
    return output;
}

async function waitUntilReady(child, url, timeout) {
    let spawnError;
    child.once("error", (error) => {
        spawnError = error;
    });
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await respondsSuccessfully(url, deadline - Date.now())) return;
        if (spawnError) throw spawnError;
        if (hasExited(child))
            throw new Error(
                `準備ができる前に終了しました（${child.signalCode ?? child.exitCode}）`,
            );
        await delay(pollInterval);
    }
    throw new Error(`${timeout}ms 以内に ${url} が成功を返しませんでした`);
}

async function respondsSuccessfully(url, remaining) {
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(
                Math.max(1, Math.min(requestTimeout, remaining)),
            ),
        });
        await response.body?.cancel();
        return response.ok;
    } catch {
        return false;
    }
}

function hasExited(child) {
    return child.exitCode !== null || child.signalCode !== null;
}

function createStop(child) {
    const group = createProcessGroup(child);
    const killOnExit = () => group.signal("SIGKILL");
    const endWithSignal = (signal) => {
        group.signal("SIGKILL");
        removeHandlers();
        if (process.listenerCount(signal) === 0)
            process.kill(process.pid, signal);
    };
    const removeHandlers = () => {
        process.off("exit", killOnExit);
        for (const signal of endingSignals) process.off(signal, endWithSignal);
    };
    process.on("exit", killOnExit);
    for (const signal of endingSignals) process.on(signal, endWithSignal);

    let stopping;
    return () => (stopping ??= group.stop().finally(removeHandlers));
}

function createProcessGroup(child) {
    let gone = child.pid === undefined;
    const signal = (name) => {
        if (!gone) gone = !sendSignal(child, name);
    };
    const waitUntilGone = async (timeout) => {
        const deadline = Date.now() + timeout;
        signal(0);
        while (!gone && Date.now() < deadline) {
            await delay(pollInterval);
            signal(0);
        }
    };
    child.once("exit", () => signal(0));

    return {
        signal,
        async stop() {
            signal("SIGTERM");
            await waitUntilGone(terminateTimeout);
            signal("SIGKILL");
            await waitUntilGone(killTimeout);
            gone = true;
        },
    };
}

function sendSignal(child, name) {
    if (!supportsProcessGroups) return child.kill(name);
    try {
        process.kill(-child.pid, name);
        return true;
    } catch (error) {
        if (["ESRCH", "EPERM"].includes(error.code)) return false;
        throw error;
    }
}
