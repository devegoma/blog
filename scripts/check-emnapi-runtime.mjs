import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";

const runtime = "@emnapi/runtime";
const origins = ["@astrojs/check", "@astrojs/astro2tsx"];
const lockfile =
    process.argv[2] ??
    fileURLToPath(new URL("../pnpm-lock.yaml", import.meta.url));

function findSnapshotKeys(snapshots, name) {
    return Object.keys(snapshots).filter((key) => key.startsWith(`${name}@`));
}

function readSnapshots(file) {
    const documents = parseAllDocuments(readFileSync(file, "utf8"));
    const syntaxError = documents.flatMap(({ errors }) => errors)[0];
    if (syntaxError) throw syntaxError;
    const snapshots = documents
        .map((document) => document.toJS()?.snapshots ?? {})
        .find(
            (candidate) =>
                findSnapshotKeys(candidate, "@astrojs/check").length > 0,
        );
    if (!snapshots)
        throw new Error(
            "snapshots に @astrojs/check が無く、何も確認できません。ロックファイルの形式か依存関係が変わっていないか確認し、必要なら scripts/check-emnapi-runtime.mjs の起点を見直してください",
        );
    return snapshots;
}

function resolveRuntimeVersions(snapshots, originKey) {
    const versions = new Set();
    const reached = new Set([originKey]);
    for (const key of reached) {
        const { dependencies, optionalDependencies } = snapshots[key] ?? {};
        for (const [name, reference] of Object.entries({
            ...dependencies,
            ...optionalDependencies,
        })) {
            if (name === runtime) versions.add(reference.split("(")[0]);
            reached.add(
                reference in snapshots ? reference : `${name}@${reference}`,
            );
        }
    }
    return [...versions];
}

function isPrerelease(version) {
    return version.split("+")[0].includes("-");
}

try {
    const snapshots = readSnapshots(lockfile);
    const resolved = origins
        .flatMap((origin) => findSnapshotKeys(snapshots, origin))
        .flatMap((key) =>
            resolveRuntimeVersions(snapshots, key).map((version) => ({
                origin: key.split("(")[0],
                version,
            })),
        );
    const prereleases = resolved.filter(({ version }) => isPrerelease(version));
    if (prereleases.length > 0)
        throw new Error(
            [
                `${runtime} がプレリリース版に解決されています`,
                ...prereleases.map(
                    ({ origin, version }) =>
                        `  ${origin} -> ${runtime}@${version}`,
                ),
                `\`package.json\` の devDependencies に \`${runtime}\` の安定版を固定して \`pnpm install\` し直してください`,
            ].join("\n"),
        );
    const versions = [...new Set(resolved.map(({ version }) => version))];
    console.log(
        `${runtime} の検査に成功しました（確認した版: ${versions.join(", ") || "依存なし"}）`,
    );
} catch (error) {
    console.error(`${runtime} の検査に失敗しました: ${error.message}`);
    process.exitCode = 1;
}
