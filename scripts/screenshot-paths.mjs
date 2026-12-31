import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const insideOutput = /^(?:\.{1,2}\/)*output\//;
const outputDirectory = /^(?:\.{1,2}\/)*output$/;
const pathObjects = new Set(["path", "path.posix"]);
const joinFunctions = new Set(["join", "resolve"]);
const mkdirFunctions = new Set(["mkdir", "mkdirSync"]);
const directoryProperties = new Set(["outputDir", "path", "dir"]);
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** @param {ts.Node | undefined} node */
function isOutputDirectory(node) {
    return (
        node !== undefined &&
        ts.isStringLiteralLike(node) &&
        outputDirectory.test(node.text)
    );
}

/** @param {ts.Node} node */
function isOutputText(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node))
        return insideOutput.test(node.text);
    return (
        ts.isTemplateMiddleOrTemplateTail(node) &&
        node.text.startsWith("/output/")
    );
}

/** @param {ts.Expression} callee */
function isPathJoin(callee) {
    if (ts.isIdentifier(callee)) return joinFunctions.has(callee.text);
    return (
        ts.isPropertyAccessExpression(callee) &&
        joinFunctions.has(callee.name.text) &&
        pathObjects.has(callee.expression.getText())
    );
}

/** @param {ts.Expression} callee */
function isMkdir(callee) {
    const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    return ts.isIdentifier(name) && mkdirFunctions.has(name.text);
}

/** @param {ts.Expression} argument */
function firstNamedSegment(argument) {
    if (!ts.isStringLiteralLike(argument)) return undefined;
    return argument.text
        .split("/")
        .find((segment) => !["", ".", ".."].includes(segment));
}

/** @param {readonly ts.Expression[]} args */
function findJoinedOutput(args) {
    const first = args.find((argument) => firstNamedSegment(argument));
    return first && firstNamedSegment(first) === "output" ? first : undefined;
}

/**
 * @param {ts.Node} node
 * @returns {ts.Node | undefined}
 */
function findOutputNode(node) {
    if (isOutputText(node)) return node;
    if (ts.isCallExpression(node)) {
        if (isPathJoin(node.expression))
            return findJoinedOutput(node.arguments);
        if (isMkdir(node.expression) && isOutputDirectory(node.arguments[0]))
            return node.arguments[0];
    }
    if (
        ts.isPropertyAssignment(node) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
        directoryProperties.has(node.name.text) &&
        isOutputDirectory(node.initializer)
    )
        return node.initializer;
    return undefined;
}

/**
 * @param {string} source
 * @param {string} fileName
 */
export function findOutputPaths(source, fileName) {
    const sourceFile = ts.createSourceFile(
        fileName,
        source,
        ts.ScriptTarget.Latest,
        true,
    );
    /** @type {Set<number>} */
    const lines = new Set();
    /** @param {ts.Node} node */
    const visit = (node) => {
        const found = findOutputNode(node);
        if (found)
            lines.add(
                sourceFile.getLineAndCharacterOfPosition(found.getStart()).line,
            );
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    const sourceLines = source.split("\n");
    return [...lines]
        .toSorted((a, b) => a - b)
        .map((line) => ({ line: line + 1, text: sourceLines[line].trim() }));
}

/** @param {string} root */
export function listScreenshotSources(root) {
    const config = "playwright.config.ts";
    const testSources = readdirSync(path.join(root, "tests"), {
        recursive: true,
        encoding: "utf8",
    })
        .map((name) => `tests/${name.split(path.sep).join("/")}`)
        .filter(
            (name) =>
                sourceExtension.test(name) &&
                !name.startsWith("tests/fixtures/"),
        );
    return [
        ...testSources,
        ...(existsSync(path.join(root, config)) ? [config] : []),
    ].toSorted();
}
