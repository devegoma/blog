// PreToolUse フック: サブエージェントの役割ごとの書き込み制限を機械的に強制する。
// - test-writer: tests/ と unit-tests/ 以外への書き込みを拒否する
// - reviewer: ファイル編集と、書き込みを伴うシェルコマンドを拒否する
// 拒否は exit 2 と標準エラー出力で伝える。判定できない入力は許可して終了する。
import path from "node:path";

const TEST_DIRS = ["tests", "unit-tests"];
const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

function deny(reason) {
    process.stderr.write(`[guard-roles] ${reason}\n`);
    process.exit(2);
}

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

function relativeToProject(filePath, projectDir) {
    if (typeof filePath !== "string" || filePath === "") return null;
    const absolute = path.isAbsolute(filePath)
        ? filePath
        : path.resolve(projectDir, filePath);
    return path.relative(projectDir, absolute).split(path.sep).join("/");
}

function isInTestDirs(relative) {
    if (relative === null) return false;
    return TEST_DIRS.some(
        (dir) => relative === dir || relative.startsWith(`${dir}/`),
    );
}

// シェルコマンドから、書き込み先になりそうなパスを拾う。
function writeTargets(command) {
    const targets = [];
    const redirect = /(?:^|[^\d>&])>{1,2}\s*["']?([^\s"';|&)]+)/g;
    for (const match of command.matchAll(redirect)) targets.push(match[1]);
    const segments = command.split(/&&|\|\||[;|\n]/);
    for (const segment of segments) {
        const words = segment.trim().split(/\s+/).filter(Boolean);
        const head = words[0] === "sudo" ? words[1] : words[0];
        const args = words.slice(words[0] === "sudo" ? 2 : 1);
        const paths = args.filter((word) => !word.startsWith("-"));
        if (
            [
                "rm",
                "mv",
                "cp",
                "touch",
                "mkdir",
                "tee",
                "truncate",
                "ln",
                "chmod",
            ].includes(head)
        ) {
            targets.push(...paths);
        } else if (head === "sed" && args.some((word) => /^-.*i/.test(word))) {
            targets.push(...paths.slice(1));
        } else if (
            ["npx", "pnpm", "npm", "yarn"].includes(head) &&
            args.includes("prettier") &&
            args.some((word) => word === "--write" || word === "-w")
        ) {
            targets.push(
                ...paths.filter(
                    (word) => !["exec", "dlx", "prettier"].includes(word),
                ),
            );
        }
    }
    return targets.map((target) => target.replace(/^["']|["']$/g, ""));
}

const WRITE_LIKE =
    /(^|[\s;&|(])(rm|mv|cp|touch|mkdir|tee|truncate|ln|chmod)\s|>{1,2}\s*[^\s&]|\bsed\s+-[a-zA-Z]*i|\bgit\s+(add|commit|push|checkout|switch|restore|reset|rm|mv|stash|clean|merge|rebase|apply|am|cherry-pick|revert)\b|\b(pnpm|npm|yarn)\s+(install|add|remove|update|format(?![:\w]))\b|\bprettier\b[^;&|]*\s(-w|--write)\b|\bastro\s+add\b/;

const raw = await readStdin();
let input;
try {
    input = JSON.parse(raw);
} catch {
    process.exit(0);
}

const agent = input.agent_type;
const tool = input.tool_name;
const toolInput = input.tool_input ?? {};
const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();

if (agent === "test-writer") {
    if (EDIT_TOOLS.has(tool)) {
        const target =
            toolInput.file_path ?? toolInput.notebook_path ?? toolInput.path;
        const relative = relativeToProject(target, projectDir);
        if (!isInTestDirs(relative)) {
            deny(
                `test-writer は tests/ と unit-tests/ のテストだけを書けます（対象: ${relative ?? "不明"}）。実装の変更は implementer に任せてください。`,
            );
        }
    } else if (tool === "Bash") {
        const command = String(toolInput.command ?? "");
        if (
            /\bgit\s+(commit|push|reset|checkout|switch|restore|clean|merge|rebase)\b/.test(
                command,
            )
        ) {
            deny("test-writer は git の変更操作を行えません。");
        }
        for (const target of writeTargets(command)) {
            if (target === "/dev/null" || target.startsWith("/tmp/")) continue;
            const relative = relativeToProject(target, projectDir);
            if (!isInTestDirs(relative)) {
                deny(
                    `test-writer のシェルコマンドは tests/ と unit-tests/ 以外に書き込めません（対象: ${relative}）。`,
                );
            }
        }
    }
} else if (agent === "reviewer") {
    if (EDIT_TOOLS.has(tool)) {
        deny(
            "reviewer は読み取り専用です。ファイルを変更せず、指摘として報告してください。",
        );
    }
    if (tool === "Bash") {
        const command = String(toolInput.command ?? "");
        const stripped = command
            .replace(/\d?>&\d/g, "")
            .replace(/\d?>{1,2}\s*\/dev\/null/g, "");
        if (WRITE_LIKE.test(stripped)) {
            deny(
                "reviewer は読み取り専用です。ファイルを書き換えるシェルコマンドは実行できません（検査コマンドと読み取りだけ使えます）。",
            );
        }
    }
}

process.exit(0);
