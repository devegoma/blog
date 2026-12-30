import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { generateSummary } from "../src/utils/post-summary.mjs";
import { assertProperty } from "./helpers/property.mjs";

const maxLength = 120;
const letters = ["あ", "漢", "ー", "か\u3099", "a"];
const graphemes = [...letters, "、", "。", "👨‍👩‍👧‍👦", "🇯🇵", "e\u0301"];
const nothing = { markdown: "", visible: [] };

function concatenate(parts) {
    return {
        markdown: parts.map((part) => part.markdown).join(""),
        visible: parts.flatMap((part) => part.visible),
    };
}

const grapheme = fc
    .constantFrom(...graphemes)
    .map((value) => ({ markdown: value, visible: [value] }));
const gap = fc
    .constantFrom(" ", "   ", "\t", "\n", "  \n", "\u3000", " \u3000 ")
    .map((markdown) => ({ markdown, visible: [" "] }));
const optionalGap = fc.oneof(fc.constant(nothing), gap);
const spacedGrapheme = fc.oneof(
    { weight: 5, arbitrary: grapheme },
    { weight: 1, arbitrary: fc.tuple(gap, grapheme).map(concatenate) },
);
const graphemesAfterFirst = fc.oneof(
    { weight: 5, arbitrary: fc.array(spacedGrapheme, { maxLength: 8 }) },
    {
        weight: 1,
        arbitrary: fc.array(spacedGrapheme, {
            minLength: maxLength - 10,
            maxLength: maxLength + 5,
        }),
    },
);
const plainText = fc
    .tuple(grapheme, graphemesAfterFirst)
    .map(([first, rest]) => concatenate([first, ...rest]));

const word = fc.array(fc.constantFrom(...letters), {
    minLength: 1,
    maxLength: 4,
});
const decorated = fc
    .tuple(
        fc.constantFrom(
            { open: "**", close: "**", shown: true },
            { open: "*", close: "*", shown: true },
            { open: "[", close: "](https://example.com)", shown: true },
            { open: "[**", close: "**](https://example.com)", shown: true },
            { open: "[", close: "][note]", shown: true },
            { open: "`", close: "`", shown: false },
            { open: "![", close: "](/image.png)", shown: false },
        ),
        word,
    )
    .map(([{ open, close, shown }, content]) => ({
        markdown: open + content.join("") + close,
        visible: shown ? content : [],
    }));

const paragraph = fc
    .tuple(
        fc.constantFrom(nothing, { markdown: "\u3000", visible: [" "] }),
        fc.oneof(fc.constant(nothing), decorated),
        plainText,
        fc
            .array(
                fc
                    .tuple(optionalGap, decorated, optionalGap, plainText)
                    .map(concatenate),
                { maxLength: 3 },
            )
            .map(concatenate),
        fc.oneof(
            fc.constant(nothing),
            fc.tuple(optionalGap, decorated).map(concatenate),
        ),
    )
    .map(concatenate);

const excludedBlock = fc
    .tuple(
        fc.constantFrom(
            (text) => `## ${text}`,
            (text) => `- ${text}\n- ${text}`,
            (text) => `1. ${text}`,
            (text) => `> ${text}`,
            (text) => `\`\`\`js\n${text}\n\n${text}\n\`\`\``,
            (text) => `| ${text} |\n| --- |\n| ${text} |`,
            (text) => `<aside>\n\n${text}\n\n</aside>`,
            (text) => `<aside>${text}</aside>`,
            (text) => `![${text}](/image.png)`,
            (text) => `\`${text}\``,
            (text) => `{"${text}"}`,
            (text) => `import "./${text}.js";`,
            () => "***",
        ),
        word,
    )
    .map(([render, content]) => ({
        markdown: render(content.join("")),
        visible: [],
    }));
const block = fc.oneof(paragraph, excludedBlock);

function toArticle(blocks) {
    return {
        body: [
            ...blocks.map(({ markdown }) => markdown),
            "[note]: https://example.com",
        ].join("\n\n"),
        visible: blocks
            .flatMap(({ visible }) => [" ", ...visible])
            .filter(
                (value, index, all) => value !== " " || all[index - 1] !== " ",
            ),
    };
}

const article = fc.array(block, { maxLength: 6 }).map(toArticle);
const articleWithParagraph = fc
    .tuple(
        fc.array(block, { maxLength: 3 }),
        paragraph,
        fc.array(block, { maxLength: 3 }),
    )
    .map(([before, required, after]) =>
        toArticle([...before, required, ...after]),
    );

const blank = fc.string({
    unit: fc.constantFrom(" ", "\n", "\t", "\u3000"),
    maxLength: 4,
});
const missingDescription = fc.option(blank, { nil: undefined });
const trimmedText = fc
    .oneof(
        fc.string({ unit: "grapheme", minLength: 1, maxLength: 20 }),
        fc.string({ unit: "grapheme", minLength: 115, maxLength: 150 }),
        fc.string({ minLength: 1, maxLength: 20 }),
    )
    .filter((value) => value !== "" && value === value.trim());

function expectedSummary(visible, title) {
    const text = [...visible];
    if (text[0] === " ") text.shift();
    if (text.at(-1) === " ") text.pop();
    return text.length > 0 ? text.slice(0, maxLength).join("") : title;
}

function countGraphemes(text) {
    return [
        ...new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(text),
    ].length;
}

test("タイトルがあれば説明文や本文にかかわらず概要が空にならない", () =>
    assertProperty(
        fc.property(
            fc.oneof(missingDescription, trimmedText),
            fc.option(article, { nil: { body: undefined } }),
            trimmedText,
            (description, { body }, title) => {
                assert.notEqual(
                    generateSummary({ description, body, title }).trim(),
                    "",
                );
            },
        ),
    ));

test("説明文があれば本文にかかわらず前後の空白だけを除いて使う", () =>
    assertProperty(
        fc.property(
            blank,
            trimmedText,
            blank,
            article,
            trimmedText,
            (before, description, after, { body }, title) => {
                assert.equal(
                    generateSummary({
                        description: before + description + after,
                        body,
                        title,
                    }),
                    description,
                );
            },
        ),
    ));

test("本文から作る概要は120文字以下で連続する空白がなく毎回同じになる", () =>
    assertProperty(
        fc.property(
            missingDescription,
            articleWithParagraph,
            trimmedText,
            (description, { body }, title) => {
                const summary = generateSummary({ description, body, title });
                assert(countGraphemes(summary) <= maxLength);
                assert.doesNotMatch(summary, /\s{2}|[^\S ]/u);
                assert.equal(
                    generateSummary({ description, body, title }),
                    summary,
                );
            },
        ),
    ));

test("本文から作る概要は段落の表示文字をつないだ先頭120文字、段落が無ければタイトルになる", () =>
    assertProperty(
        fc.property(
            missingDescription,
            article,
            trimmedText,
            (description, { body, visible }, title) => {
                assert.equal(
                    generateSummary({ description, body, title }),
                    expectedSummary(visible, title),
                );
            },
        ),
    ));
