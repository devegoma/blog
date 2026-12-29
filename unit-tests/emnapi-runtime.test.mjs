import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parseAllDocuments, stringify } from "yaml";

const project = fileURLToPath(new URL("../", import.meta.url));
const script = path.join(project, "scripts/check-emnapi-runtime.mjs");
const stable = "1.11.3";
const beta = "2.0.0-beta.3";

function temporaryDirectory(t) {
    const root = mkdtempSync(path.join(tmpdir(), "emnapi-runtime-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

function run(args, cwd) {
    return spawnSync(process.execPath, [script, ...args], {
        cwd,
        encoding: "utf8",
    });
}

function runLockfile(t, content) {
    const root = temporaryDirectory(t);
    const lockfile = path.join(root, "pnpm-lock.yaml");
    writeFileSync(lockfile, content);
    return run([lockfile], root);
}

function createLockfile(snapshots) {
    return [
        { lockfileVersion: "9.0", snapshots: { "pnpm@12.16.1": {} } },
        { lockfileVersion: "9.0", snapshots },
    ]
        .map((document) => `---\n${stringify(document)}`)
        .join("\n");
}

function wasmRuntimeSnapshot(version) {
    return {
        [`@napi-rs/wasm-runtime@1.2.4(@emnapi/runtime@${version})`]: {
            dependencies: { "@emnapi/runtime": version },
        },
        [`@emnapi/runtime@${version}`]: {},
    };
}

function astro2tsxSnapshot(version) {
    return {
        [`@astrojs/astro2tsx@0.1.3(@emnapi/runtime@${version})`]: {
            dependencies: {
                "@napi-rs/wasm-runtime": `1.2.4(@emnapi/runtime@${version})`,
            },
        },
        ...wasmRuntimeSnapshot(version),
    };
}

function checkSnapshot(version, dependencyType = "dependencies") {
    return {
        [`@astrojs/check@0.9.12(@emnapi/runtime@${version})`]: {
            [dependencyType]: {
                "@napi-rs/wasm-runtime": `1.2.4(@emnapi/runtime@${version})`,
            },
        },
        ...wasmRuntimeSnapshot(version),
    };
}

function parseSnapshots(content) {
    return parseAllDocuments(content).at(-1).toJS().snapshots;
}

function findSnapshotKey(snapshots, name) {
    const key = Object.keys(snapshots).find((candidate) =>
        candidate.startsWith(`${name}@`),
    );
    assert(key, `${name} がロックファイルにありません`);
    return key;
}

function resolveAstroToolsToPrerelease(content, version) {
    const snapshots = parseSnapshots(content);
    const astro2tsx = findSnapshotKey(snapshots, "@astrojs/astro2tsx");
    const wasmRuntime = `@napi-rs/wasm-runtime@${snapshots[astro2tsx].dependencies["@napi-rs/wasm-runtime"]}`;
    const useVersion = (text) =>
        text.replace(
            /\(@emnapi\/runtime@[^()]+\)/g,
            () => `(@emnapi/runtime@${version})`,
        );
    return content
        .split(/\n(?= {2}\S)/)
        .map((block) => {
            if (block.startsWith(`  '${wasmRuntime}':`))
                return useVersion(block).replace(
                    /('@emnapi\/runtime': )\S+/,
                    (_, key) => `${key}${version}`,
                );
            return /^ {2}'@astrojs\/(?:astro2tsx|check|language-server)@/.test(
                block,
            )
                ? useVersion(block)
                : block;
        })
        .join("\n");
}

function assertRejected(result, { origin, version }) {
    assert.equal(result.status, 1, result.stderr + result.stdout);
    for (const expected of [
        origin,
        version,
        "package.json",
        "devDependencies",
        "@emnapi/runtime",
        "pnpm install",
    ])
        assert(
            result.stderr.includes(expected),
            `stderr に ${expected} がありません:\n${result.stderr}`,
        );
}

test("今のロックファイルは別の作業ディレクトリから引数なしで検査しても成功する", (t) => {
    const result = run([], temporaryDirectory(t));
    assert.equal(result.status, 0, result.stderr);
});

test("今のロックファイルでAstroの型検査がベータ版に解決されると版と直し方を示して失敗する", (t) => {
    const original = readFileSync(path.join(project, "pnpm-lock.yaml"), "utf8");
    const changed = resolveAstroToolsToPrerelease(original, beta);
    assert.notEqual(changed, original);

    const snapshots = parseSnapshots(changed);
    const suffix = `(@emnapi/runtime@${beta})`;
    const check = findSnapshotKey(snapshots, "@astrojs/check");
    const languageServer = `@astrojs/language-server@${snapshots[check].dependencies["@astrojs/language-server"]}`;
    const astro2tsx = `@astrojs/astro2tsx@${snapshots[languageServer]?.dependencies["@astrojs/astro2tsx"]}`;
    const wasmRuntime = `@napi-rs/wasm-runtime@${snapshots[astro2tsx]?.dependencies["@napi-rs/wasm-runtime"]}`;
    for (const key of [check, languageServer, astro2tsx, wasmRuntime])
        assert(key.includes(suffix), `${key} が書き換わっていません`);
    assert.equal(snapshots[wasmRuntime]?.dependencies["@emnapi/runtime"], beta);

    assertRejected(runLockfile(t, changed), {
        origin: "@astrojs/astro2tsx",
        version: beta,
    });
});

for (const version of [beta, "2.0.0-alpha.4", "2.0.0-rc.1"]) {
    test(`@astrojs/astro2tsxだけが${version}に解決されると失敗する`, (t) => {
        const result = runLockfile(
            t,
            createLockfile({
                ...checkSnapshot(stable),
                ...astro2tsxSnapshot(version),
            }),
        );
        assertRejected(result, { origin: "@astrojs/astro2tsx", version });
    });
}

for (const dependencyType of ["dependencies", "optionalDependencies"]) {
    test(`@astrojs/checkが${dependencyType}からベータ版に解決されると失敗する`, (t) => {
        const result = runLockfile(
            t,
            createLockfile({
                ...checkSnapshot(beta, dependencyType),
                ...astro2tsxSnapshot(stable),
            }),
        );
        assertRejected(result, { origin: "@astrojs/check", version: beta });
    });
}

test("起点からたどれないベータ版だけなら成功する", (t) => {
    const result = runLockfile(
        t,
        createLockfile({
            ...checkSnapshot(stable),
            ...astro2tsxSnapshot(stable),
            "@astrojs/compiler-binding-wasm32-wasi@0.6.0": {
                dependencies: { "@emnapi/runtime": beta },
            },
            [`@emnapi/runtime@${beta}`]: {},
        }),
    );
    assert.equal(result.status, 0, result.stderr);
});

test("@astrojs/checkがロックファイルに無ければ検査の空振りとして失敗する", (t) => {
    const result = runLockfile(t, createLockfile(astro2tsxSnapshot(stable)));
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stderr, /@astrojs\/check/);
});

test("lintから@emnapi/runtimeの検査を呼び出す", () => {
    const { scripts } = JSON.parse(
        readFileSync(path.join(project, "package.json"), "utf8"),
    );
    assert.match(scripts.lint, /node scripts\/check-emnapi-runtime\.mjs/);
});
