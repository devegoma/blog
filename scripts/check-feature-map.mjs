import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { screens } from "./verify-ui.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const heading = "## 機能マップ";
const file = process.argv[2] ?? path.join(root, "CLAUDE.md");
const screenNames = new Set(screens.map(({ name }) => name));

function sectionBounds(lines) {
    const start = lines.findIndex((line) => line.startsWith(heading));
    if (start === -1)
        throw new Error(
            `${file} に「${heading}」で始まる見出しがありません。見出しを戻すか、scripts/check-feature-map.mjs の heading を見直してください`,
        );
    const next = lines.findIndex(
        (line, index) => index > start && line.startsWith("## "),
    );
    return [start, next === -1 ? lines.length : next];
}

function readNotations(markdown) {
    const lines = markdown.split("\n");
    const [start, end] = sectionBounds(lines);
    return lines.slice(start, end).flatMap((line, index) =>
        [...line.matchAll(/`([^`]+)`/g)].map(([, text]) => ({
            text,
            line: start + index + 1,
        })),
    );
}

function splitRow(line) {
    return line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
}

function emptyRelatedFiles(markdown) {
    const lines = markdown.split("\n");
    const [start, end] = sectionBounds(lines);
    const empty = [];
    let column = -1;
    for (let index = start; index < end; index++) {
        const line = lines[index];
        if (!line.startsWith("|")) {
            column = -1;
            continue;
        }
        const cells = splitRow(line);
        if (column === -1) {
            column = cells.indexOf("関係するファイル");
            continue;
        }
        if (/^:?-+:?$/.test(cells[0] ?? "")) continue;
        const related = cells[column] ?? "";
        if (!/`[^`]+`/.test(related))
            empty.push({
                operation: cells[0] || "（操作名なし）",
                line: index + 1,
            });
    }
    return empty;
}

function isPathFromRoot(text) {
    return (
        path.posix.normalize(text) === text &&
        text.split("/")[0] !== ".." &&
        existsSync(path.join(root, text))
    );
}

const rootDirs = new Set(
    readdirSync(root).filter((name) => {
        try {
            return statSync(path.join(root, name)).isDirectory();
        } catch {
            return false;
        }
    }),
);

function isMistypedRootPath(text) {
    return text.startsWith("/") && rootDirs.has(text.slice(1).split("/")[0]);
}

try {
    const markdown = readFileSync(file, "utf8");
    const candidates = readNotations(markdown).filter(
        ({ text }) =>
            (!text.startsWith("/") || isMistypedRootPath(text)) &&
            !screenNames.has(text),
    );
    const missing = candidates.filter(
        ({ text }) => text.startsWith("/") || !isPathFromRoot(text),
    );
    if (missing.length > 0)
        throw new Error(
            [
                "存在しないパスか画面名があります",
                ...missing.map(({ text, line }) => `${file}:${line}: ${text}`),
                "ファイルやディレクトリは、リポジトリのルートからの完全なパスで書いてください（例: `src/styles/home.css`）",
                "撮る画面の名前は、scripts/verify-ui.mjs の screens の name に合わせてください",
                "それ以外の語は、バッククォートを外してください",
            ].join("\n"),
        );
    const emptyRelated = emptyRelatedFiles(markdown);
    if (emptyRelated.length > 0)
        throw new Error(
            [
                "「関係するファイル」の列が空の行があります",
                ...emptyRelated.map(
                    ({ operation, line }) => `${file}:${line}: ${operation}`,
                ),
                "「関係するファイル」の列に、関係するファイルのパスをバッククォートで囲んで書いてください",
            ].join("\n"),
        );
    if (candidates.length === 0)
        throw new Error(
            `${file} の「${heading}」の節にパスが1件も無く、何も確認できません。ファイルのパスをバッククォートで囲んで書いてください`,
        );
    console.log(
        `機能マップの検査に成功しました（確認したパス: ${candidates.length} 件）`,
    );
} catch (error) {
    console.error(`機能マップの検査に失敗しました: ${error.message}`);
    process.exitCode = 1;
}
