// Stop / SubagentStop フック: 応答を終える前に Lint・整形・型チェックを実行する。
// 失敗したら exit 2 で終了を止め、出力を Claude に返して修正させる。
// test-writer は「失敗するテストを書く」担当で、作業途中の状態が正常なので対象外。
import { spawnSync } from "node:child_process";

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

let input = {};
try {
    input = JSON.parse((await readStdin()) || "{}");
} catch {
    input = {};
}

if (input.agent_type === "test-writer") process.exit(0);

const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const steps = [
    ["lint", ["lint"]],
    ["format:check", ["format:check"]],
    ["check", ["check"]],
];
for (const [name, args] of steps) {
    const run = spawnSync("pnpm", args, {
        cwd: projectDir,
        encoding: "utf8",
        timeout: 240000,
    });
    if (run.status !== 0) {
        const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim();
        const tail = output.split("\n").slice(-40).join("\n");
        process.stderr.write(
            `[stop-check] pnpm ${name} が失敗しました。修正してから終了してください。\n${tail}\n`,
        );
        process.exit(2);
    }
}
process.exit(0);
