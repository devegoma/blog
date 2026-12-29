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
];
