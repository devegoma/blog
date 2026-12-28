import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const testsDir = fileURLToPath(new URL("../tests/", import.meta.url));

test("Playwright の spec は Git 追跡中の output/ に保存しない", () => {
    const specs = readdirSync(testsDir, { recursive: true }).filter((name) =>
        name.endsWith(".spec.ts"),
    );
    assert.notEqual(specs.length, 0, "tests/ に *.spec.ts が見つかりません");

    const violations = specs.flatMap((name) =>
        readFileSync(path.join(testsDir, name), "utf8")
            .split("\n")
            .flatMap((line, index) =>
                /["'`](?:\.\/)?output\//.test(line)
                    ? [`tests/${name}:${index + 1}: ${line.trim()}`]
                    : [],
            ),
    );
    assert.equal(
        violations.length,
        0,
        `output/ ではなく test-results/screenshots/ に保存してください:\n${violations.join("\n")}`,
    );
});
