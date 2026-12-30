import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { screens } from "./verify-ui.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const heading = "## 機能マップ";
const file = process.argv[2] ?? path.join(root, "CLAUDE.md");
const screenNames = new Set(screens.map(({ name }) => name));

function readNotations(markdown) {
    const lines = markdown.split("\n");
    const start = lines.findIndex((line) => line.startsWith(heading));
    if (start === -1)
        throw new Error(
            `${file} に「${heading}」で始まる見出しがありません。見出しを戻すか、scripts/check-feature-map.mjs の heading を見直してください`,
        );
    const next = lines.findIndex(
        (line, index) => index > start && line.startsWith("## "),
    );
    return lines
        .slice(0, next === -1 ? undefined : next)
        .flatMap((line, index) =>
            index < start
                ? []
                : [...line.matchAll(/`([^`]+)`/g)].map(([, text]) => ({
                      text,
                      line: index + 1,
                  })),
        );
}

function isPathFromRoot(text) {
    return (
        path.posix.normalize(text) === text &&
        text.split("/")[0] !== ".." &&
        existsSync(path.join(root, text))
    );
}

try {
    const candidates = readNotations(readFileSync(file, "utf8")).filter(
        ({ text }) => !text.startsWith("/") && !screenNames.has(text),
    );
    const missing = candidates.filter(({ text }) => !isPathFromRoot(text));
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
