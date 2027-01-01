import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseAllDocuments } from "yaml";

const lockfile = new URL("../pnpm-lock.yaml", import.meta.url);

function readVersions(name) {
    const prefix = `${name}@`;
    const versions = parseAllDocuments(readFileSync(lockfile, "utf8"))
        .flatMap((document) => Object.keys(document.toJS()?.packages ?? {}))
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length));
    assert(
        versions.length > 0,
        `pnpm-lock.yaml に ${name} が見つからず、版を確認できません。ロックファイルの形式を確認し、依存関係から外れたのならこのテストを見直してください`,
    );
    return versions;
}

function isAtLeast(version, stableMinimum) {
    const [core, prerelease] = version.split("+")[0].split(/-(.*)/s);
    const actual = core.split(".").map(Number);
    const minimum = stableMinimum.split(".").map(Number);
    const index = actual.findIndex((part, i) => part !== minimum[i]);
    return index === -1 ? !prerelease : actual[index] > minimum[index];
}

function assertAllAtLeast(name, versions, minimum) {
    const outdated = versions.filter((version) => !isAtLeast(version, minimum));
    assert.deepEqual(
        outdated,
        [],
        `脆弱性のある ${name}（${minimum} 未満）が pnpm-lock.yaml に残っています: ${outdated.join(", ")}。pnpm-workspace.yaml の overrides を確認して pnpm install し直してください`,
    );
}

test("ロックファイルの minimatch 11系はすべて 11.0.25 以上に解決される", () => {
    const versions = readVersions("minimatch").filter((version) =>
        version.startsWith("11."),
    );
    assertAllAtLeast("minimatch 11系", versions, "11.0.25");
});

test("ロックファイルの @isaacs/nonrecursive-glob-match はすべて 1.1.11 以上に解決される", () => {
    const name = "@isaacs/nonrecursive-glob-match";
    assertAllAtLeast(name, readVersions(name), "1.1.11");
});

test("版の比較は桁の繰り上がりとプレリリースを正しく扱う", () => {
    for (const version of ["11.0.25", "11.0.100", "11.1.0", "11.1.0-rc.1"]) {
        assert.equal(isAtLeast(version, "11.0.25"), true, version);
    }
    for (const version of ["11.0.9", "11.0.25-rc.1", "11.0.0"]) {
        assert.equal(isAtLeast(version, "11.0.25"), false, version);
    }
    assert.equal(isAtLeast("1.2.0", "1.1.11"), true);
    assert.equal(isAtLeast("1.1.0", "1.1.11"), false);
});
