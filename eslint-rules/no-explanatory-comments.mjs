const toolDirectives = [
    /^eslint-(?:disable|enable)(?:-next-line|-line)?(?:\s+[\w@/-]+(?:\s*,\s*[\w@/-]+)*)?(?:\s+--\s.*)?$/s,
    /^prettier-ignore$/,
    /^@ts-(?:expect-error|ignore|nocheck|check)(?:\s.*)?$/s,
    /^\/\s*<reference\s[^>]*\/>$/,
    /^@vite-ignore$/,
    /^[@#]__PURE__$/,
];

const licenseNotices = [
    /^!.*\b(?:licen[sc]ed?|copyright|SPDX|MIT|ISC|BSD|Apache|MPL|A?GPL|LGPL|CC0)\b/is,
    /^[\s*]*@license\s/,
    /^[\s*]*SPDX-License-Identifier:/,
    /^[\s*]*Copyright\s+(?:\(c\)|©|\d{4})/i,
];

const cssTokens =
    /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|(?<![\w-])url\(\s*(?!["'\s])(?:\\[\s\S]|[^)\\])*\)|(?<comment>\/\*[\s\S]*?(?:\*\/|$))/gi;
const jsonTokens =
    /"(?:\\[\s\S]|[^"\\\n])*"|(?<comment>\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$))/g;

function findComments(text, tokens) {
    return [...text.matchAll(tokens)]
        .filter(({ groups }) => groups.comment)
        .map(({ index, groups: { comment } }) => ({
            type: comment.startsWith("//") ? "Line" : "Block",
            value: comment.slice(2).replace(/\*\/$/, ""),
            range: [index, index + comment.length],
        }));
}

function locate(text, [start, end]) {
    const position = (offset) => {
        const precedingLines = text.slice(0, offset).split(/\r\n|[\r\n]/);
        return {
            line: precedingLines.length,
            column: precedingLines.at(-1).length,
        };
    };
    return { start: position(start), end: position(end) };
}

function commentOnlyParser(name, tokens) {
    return {
        meta: { name, version: "1.0.0" },
        parseForESLint(text) {
            const range = [0, text.length];
            return {
                ast: {
                    type: "Program",
                    sourceType: "module",
                    body: [],
                    tokens: [],
                    comments: findComments(text, tokens).map((comment) => ({
                        ...comment,
                        loc: locate(text, comment.range),
                    })),
                    range,
                    loc: locate(text, range),
                },
            };
        },
    };
}

export const cssCommentParser = commentOnlyParser("css-comments", cssTokens);
export const jsonCommentParser = commentOnlyParser("json-comments", jsonTokens);

function skipBracedType(text) {
    let depth = 0;
    for (let index = 0; index < text.length; index++) {
        if (text[index] === "{") depth++;
        if (text[index] === "}") depth--;
        if (depth === 0) return text.slice(index + 1);
    }
    return undefined;
}

function isTypeOnlyJsdoc({ type, value }) {
    if (type !== "Block" || !value.startsWith("*")) return false;
    let rest = value
        .slice(1)
        .replace(/^[ \t]*\*/gm, "")
        .trim();
    if (!rest) return false;
    while (rest) {
        const tag = /^@(param|returns|type)\s*(?=\{)/.exec(rest);
        if (!tag) return false;
        rest = skipBracedType(rest.slice(tag[0].length));
        if (rest === undefined) return false;
        if (tag[1] === "param") {
            const name =
                /^\s+(?:[\w$.]+|\[[\w$.]+(?:=[^\]\s]*)?\])(?=\s|$)/.exec(rest);
            if (!name) return false;
            rest = rest.slice(name[0].length);
        }
        rest = rest.trimStart();
    }
    return true;
}

function isAllowed(comment, allowedTexts) {
    const text = comment.value.trim();
    return (
        comment.type === "Shebang" ||
        allowedTexts.includes(text) ||
        toolDirectives.some((pattern) => pattern.test(text)) ||
        licenseNotices.some((pattern) => pattern.test(comment.value)) ||
        isTypeOnlyJsdoc(comment)
    );
}

const noExplanatory = {
    meta: {
        type: "suggestion",
        schema: [
            {
                type: "object",
                properties: {
                    allow: { type: "array", items: { type: "string" } },
                },
                additionalProperties: false,
            },
        ],
        defaultOptions: [{ allow: [] }],
        messages: {
            explanatory:
                "説明のコメントは書けません。名前の付け方や関数の分け方で意図を示す。守らせたい決まりなら lint ルールにする。書けるのは、説明文の無い JSDoc の型注釈（@param・@returns・@type）、ツールへの指示（eslint-disable・prettier-ignore・@ts-expect-error など）、ライセンス表記だけです。",
        },
    },
    create(context) {
        const { sourceCode } = context;
        const [{ allow }] = context.options;
        const check = (comment) => {
            if (!isAllowed(comment, allow))
                context.report({ loc: comment.loc, messageId: "explanatory" });
        };
        return {
            Program: () => sourceCode.getAllComments().forEach(check),
            AstroHTMLComment: check,
            "JSXElement[openingElement.name.name='style'] > AstroRawText"(
                node,
            ) {
                const styleStart = node.range[0];
                for (const comment of findComments(node.value, cssTokens)) {
                    const [start, end] = comment.range.map((offset) =>
                        sourceCode.getLocFromIndex(styleStart + offset),
                    );
                    check({ ...comment, loc: { start, end } });
                }
            },
        };
    },
};

export const commentsPlugin = { rules: { "no-explanatory": noExplanatory } };
