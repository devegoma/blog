import path from "node:path";

const repositoryRoot = toPosixPath(path.dirname(import.meta.dirname));

function toPosixPath(filePath) {
    return filePath.replaceAll(path.sep, "/");
}

function toSegments(filePath) {
    return filePath.split("/").filter(Boolean);
}

function staticString(node) {
    if (node?.type === "Literal" && typeof node.value === "string")
        return node.value;
    if (node?.type === "TemplateLiteral" && node.expressions.length === 0)
        return node.quasis[0].value.cooked;
    return undefined;
}

function resolveImport(source, importerDirectory) {
    const [importPath] = source.split(/[?#]/, 1);
    if (importPath.startsWith("/"))
        return path.posix.join(repositoryRoot, importPath);
    if (/^\.\.?\//.test(importPath))
        return path.posix.join(importerDirectory, importPath);
    return undefined;
}

function isInside(filePath, directory) {
    return filePath === directory || filePath.startsWith(`${directory}/`);
}

function findClosingBrace(text, start) {
    let depth = 0;
    for (let index = start; index < text.length; index++) {
        if (text[index] === "{") depth++;
        if (text[index] === "}") depth--;
        if (depth === 0) return index;
    }
    return -1;
}

function splitAlternatives(text) {
    const alternatives = [""];
    let depth = 0;
    for (const character of text) {
        if (character === "{") depth++;
        if (character === "}") depth--;
        if (character === "," && depth === 0) alternatives.push("");
        else alternatives[alternatives.length - 1] += character;
    }
    return alternatives;
}

function expandBraces(pattern, searchFrom = 0) {
    const start = pattern.indexOf("{", searchFrom);
    if (start === -1) return [pattern];
    const end = findClosingBrace(pattern, start);
    if (end === -1) return expandBraces(pattern, start + 1);
    const alternatives = splitAlternatives(pattern.slice(start + 1, end));
    if (alternatives.length === 1) return expandBraces(pattern, start + 1);
    return alternatives.flatMap((alternative) =>
        expandBraces(
            pattern.slice(0, start) + alternative + pattern.slice(end + 1),
            start,
        ),
    );
}

function resolveGlobBase(base, importerDirectory) {
    if (base?.startsWith("/")) return path.posix.join(repositoryRoot, base);
    return path.posix.join(importerDirectory, base ?? "");
}

function resolveGlob(pattern, baseDirectory) {
    if (pattern.startsWith("/"))
        return path.posix.join(repositoryRoot, pattern);
    if (/^\.\.?\//.test(pattern))
        return path.posix.join(baseDirectory, pattern);
    if (pattern.startsWith("**")) return `/${pattern}`;
    return undefined;
}

function segmentMatches(segment, pattern) {
    return segment === pattern || path.posix.matchesGlob(segment, pattern);
}

function canMatchFileInside(glob, directory) {
    const patterns = toSegments(glob);
    const segments = toSegments(directory);
    for (const [index, segment] of segments.entries()) {
        const pattern = patterns[index];
        if (pattern === "**") return true;
        if (pattern === undefined || !segmentMatches(segment, pattern))
            return false;
    }
    return patterns.length > segments.length;
}

function globReaches(glob, baseDirectory, directories) {
    const isNegative = glob.startsWith("!");
    const reaches = isNegative ? isInside : canMatchFileInside;
    return expandBraces(isNegative ? glob.slice(1) : glob)
        .map((pattern) => resolveGlob(pattern, baseDirectory))
        .filter((pattern) => pattern !== undefined)
        .some((pattern) =>
            directories.some((directory) => reaches(pattern, directory)),
        );
}

function isImportMetaGlob({ type, computed, object, property }) {
    return (
        type === "MemberExpression" &&
        !computed &&
        property.name === "glob" &&
        object.type === "MetaProperty" &&
        object.meta.name === "import" &&
        object.property.name === "meta"
    );
}

function staticBase(options) {
    if (options?.type !== "ObjectExpression") return undefined;
    const property = options.properties.find(
        ({ type, computed, key }) =>
            type === "Property" &&
            !computed &&
            (key.name === "base" || key.value === "base"),
    );
    return staticString(property?.value);
}

export const importBoundary = {
    meta: {
        type: "problem",
        schema: [
            {
                type: "object",
                properties: {
                    directories: { type: "array", items: { type: "string" } },
                    message: { type: "string" },
                },
                required: ["directories", "message"],
                additionalProperties: false,
            },
        ],
    },
    create(context) {
        const [{ directories, message }] = context.options;
        const importerDirectory = toPosixPath(
            path.dirname(path.resolve(context.physicalFilename)),
        );
        const forbiddenDirectories = directories.map((directory) =>
            path.posix.join(repositoryRoot, directory),
        );

        function checkSource(node) {
            const source = staticString(node);
            if (source === undefined) return;
            const target = resolveImport(source, importerDirectory);
            if (
                target !== undefined &&
                forbiddenDirectories.some((directory) =>
                    isInside(target, directory),
                )
            )
                context.report({ node, message });
        }

        function checkGlobCall({ callee, arguments: [patterns, options] }) {
            if (!isImportMetaGlob(callee)) return;
            const baseDirectory = resolveGlobBase(
                staticBase(options),
                importerDirectory,
            );
            const nodes =
                patterns?.type === "ArrayExpression"
                    ? patterns.elements
                    : [patterns];
            for (const node of nodes) {
                const glob = staticString(node);
                if (
                    glob !== undefined &&
                    globReaches(glob, baseDirectory, forbiddenDirectories)
                )
                    context.report({ node, message });
            }
        }

        return {
            ":matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType)":
                ({ source }) => checkSource(source),
            "TSImportEqualsDeclaration > TSExternalModuleReference": ({
                expression,
            }) => checkSource(expression),
            CallExpression: checkGlobCall,
        };
    },
};
