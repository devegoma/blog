import tseslint from "typescript-eslint";
import astro from "eslint-plugin-astro";
import prettier from "eslint-config-prettier";
import {
    commentsPlugin,
    cssCommentParser,
    jsonCommentParser,
} from "./eslint-rules/no-explanatory-comments.mjs";

const commentCheckedDirectories = "{src,scripts,tests,unit-tests,eslint-rules}";
const commentCheckedJson = ["tsconfig.json", ".vscode/*.json"];

function forbidImportsFrom(directories, message) {
    const regex = `^(?:(?:\\./)?(?:\\.\\./)+(?:src/)?|/src/)(?:${directories.join("|")})(?:/|$)`;
    const matcher = String(new RegExp(regex));
    const selector = [
        `:matches(ImportExpression, TSImportType)[source.value=${matcher}]`,
        `ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.cooked=${matcher}]`,
    ].join(", ");

    return {
        "no-restricted-imports": ["error", { patterns: [{ regex, message }] }],
        "no-restricted-syntax": ["error", { selector, message }],
    };
}

function forbidSyntax(selectors, message) {
    return {
        meta: { type: "problem", schema: [] },
        create: (context) => ({
            [selectors.join(", ")]: (node) => context.report({ node, message }),
        }),
    };
}

const homeLayout = "src/layouts/HomeLayout.astro";
const clientScriptFiles = [
    homeLayout,
    "src/layouts/Layout.astro",
    "src/components/HomePage.astro",
    "src/components/TagPage.astro",
    "src/components/CodeBlock.astro",
];
const inlineDirectiveFiles = [homeLayout];
const localStorageFiles = [homeLayout];
const astroInternalFiles = ["src/config/production-image-service.mjs"];

const astroPublicEntries = [
    "client",
    "components",
    "config",
    "container",
    "env",
    "errors",
    "loaders",
    "markdown",
    "middleware",
    "types",
    "zod",
];
const astroInternalSource = String(
    new RegExp(
        `^astro/(?!(?:${astroPublicEntries.join("|")})$)|(?:^|/)node_modules/astro/`,
    ),
);

const blogPlugin = {
    rules: {
        "client-script": forbidSyntax(
            ["JSXElement[openingElement.name.name='script']"],
            `<script> は決めたファイル（${clientScriptFiles.join("・")}）以外に書けません。表示の切り替えは CSS と HTML（details 要素や :checked など）で行ってください。`,
        ),
        "inline-directive": forbidSyntax(
            ["JSXAttribute[name.namespace.name='is'][name.name.name='inline']"],
            `is:inline は決めたファイル（${inlineDirectiveFiles.join("・")}）以外で使えません。表示の切り替えは CSS と HTML（details 要素や :checked など）で行い、スタイルは is:inline を付けない <style> か src/styles に書いてください。`,
        ),
        "local-storage": forbidSyntax(
            [
                "Identifier[name='localStorage']:not(Property[shorthand=true] > Identifier.value)",
                "Literal[value='localStorage']",
                "TemplateElement[value.cooked='localStorage']",
                "JSXAttribute[name.name=/^on/i] Literal[value=/\\blocalStorage\\b/]",
                "JSXAttribute[name.name=/^on/i] TemplateElement[value.cooked=/\\blocalStorage\\b/]",
            ],
            `localStorage は決めたファイル（${localStorageFiles.join("・")}）以外で使えません。配色の保存は HomeLayout に任せ、ほかの場所では端末に状態を保存しないでください。`,
        ),
        "astro-internal": forbidSyntax(
            [
                `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType)[source.value=${astroInternalSource}]`,
                `ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.cooked=${astroInternalSource}]`,
            ],
            `Astro の内部モジュールは決めたファイル（${astroInternalFiles.join("・")}）以外から import できません。astro:assets や astro/config などの公開入口を使ってください。Astro の公式文書にある公開入口が一覧に無ければ、eslint.config.mjs の astroPublicEntries に追加してください。`,
        ),
    },
};

function allowIn(files, rule) {
    return {
        files: files.flatMap((file) =>
            file.endsWith(".astro") ? [file, `${file}/**`] : [file],
        ),
        rules: { [rule]: "off" },
    };
}

export default [
    {
        ignores: [
            "dist/**",
            "dist-verification/**",
            ".astro/**",
            ".astro-verification/**",
            "playwright-report/**",
            "test-results/**",
            "tmp/worktrees/**",
        ],
    },
    ...tseslint.configs.recommended,
    ...astro.configs.recommended,
    prettier,
    {
        files: [`${commentCheckedDirectories}/**/*.css`],
        languageOptions: { parser: cssCommentParser },
    },
    {
        files: commentCheckedJson,
        languageOptions: { parser: jsonCommentParser },
    },
    {
        files: [
            `${commentCheckedDirectories}/**`,
            "*.{js,mjs,cjs,ts,mts,cts}",
            ...commentCheckedJson,
        ],
        plugins: { comments: commentsPlugin },
        rules: { "comments/no-explanatory": "error" },
    },
    {
        files: ["scripts/check-latest-main.mjs"],
        rules: {
            "comments/no-explanatory": [
                "error",
                {
                    allow: [
                        "Remote errors can include credential-bearing URLs; only log the decision.",
                    ],
                },
            ],
        },
    },
    {
        files: ["src/{data,utils,config}/**"],
        rules: forbidImportsFrom(
            ["pages", "components", "layouts", "styles"],
            "データ層から UI 側（src/pages・src/components・src/layouts・src/styles）を import できません。共有する処理や型は src/data・src/utils・src/config に置き、UI 側から import してください。",
        ),
    },
    {
        files: ["src/{components,layouts}/**"],
        rules: forbidImportsFrom(
            ["pages"],
            "共有 UI から src/pages を import できません。共有する UI は src/components・src/layouts に、データや処理は src/data・src/utils に移し、src/pages から import してください。",
        ),
    },
    {
        plugins: { blog: blogPlugin },
        rules: {
            "blog/client-script": "error",
            "blog/inline-directive": "error",
            "blog/astro-internal": "error",
        },
    },
    {
        files: ["src/**"],
        rules: { "blog/local-storage": "error" },
    },
    allowIn(clientScriptFiles, "blog/client-script"),
    allowIn(inlineDirectiveFiles, "blog/inline-directive"),
    allowIn(localStorageFiles, "blog/local-storage"),
    allowIn(astroInternalFiles, "blog/astro-internal"),
];
