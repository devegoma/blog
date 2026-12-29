# CLAUDE.md — devegoma/blog

本人が学習の記録を執筆・公開する個人ブログです。このファイルは、AI開発チーム（オーケストレーターとサブエージェント）がこのリポジトリで作業するときの手引きです。
用語は [CONTEXT.md](CONTEXT.md) と [docs/GLOSSARY.md](docs/GLOSSARY.md)、Issueの扱いは [AGENTS.md](AGENTS.md) と `docs/agents/` に従います。

## 共通ルールとの関係

AI開発チームの役割・手順、フック、共通のコーディング規約と完了の定義は、`~/.claude/CLAUDE.md`（管理元は `devegoma/ai-team-harness`）にあります。食い違う場合はこのファイルを優先します。

このリポジトリでの補足:

- **完了判定コマンド**は `pnpm verify` です。
- 終了前の検査は、時間のかかる `pnpm verify` の代わりに `pnpm lint && pnpm format:check && pnpm check` を実行します（[.claude/harness.json](.claude/harness.json) で指定）。
- test-writer が書いてよいのは `tests/`（Playwright の `*.spec.ts` と `tests/fixtures/`）と `unit-tests/`（`*.test.mjs`）だけです。`scripts/check-*.mjs` の変更が必要なら、オーケストレーターに提案します。

## 技術構成

- Astro 7（静的出力）+ MDX + Tailwind CSS 4
- パッケージ管理は pnpm 12.16.1、Node.js は 24.22.1（`.nvmrc`）。`engine-strict` のためバージョン違いはインストール失敗になります
- Lint: ESLint（警告も失敗扱い）／整形: Prettier（インデント4スペース・LF）／型: `astro check`
- テスト: `node --test` の単体テスト（`unit-tests/`）、Nodeスクリプトの検査（`scripts/check-*.mjs`）、Playwright（`tests/`、Chromium・Firefox × 1280/1920/390px）
- ホスティング: Cloudflare Pages（プロジェクト `blog`）。`main` への push で CI が検査済み成果物を公開します

## セットアップとコマンド

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox   # Linux では --with-deps を付ける
```

| コマンド                                                | 内容                                                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm verify`                                           | **完了判定用の一括チェック**。Lint → 整形チェック → 型チェック → `pnpm test` を順に実行 |
| `pnpm lint`                                             | ESLint（`--max-warnings 0`）                                                            |
| `pnpm format` / `pnpm format:check`                     | Prettier で整形 / 整形を検査                                                            |
| `pnpm check`                                            | Astro / TypeScript の型チェック（※一括チェックではない）                                |
| `pnpm test`                                             | 単体・各種検査・本番/検証ビルド・Playwright を直列実行（2〜4分）                        |
| `pnpm test:unit`                                        | 単体テストのみ（速い）                                                                  |
| `pnpm dev`                                              | 正式記事と下書きの執筆用サーバー（http://localhost:4321/）                              |
| `pnpm build` / `pnpm preview`                           | 本番用を `dist/` に生成 / 確認                                                          |
| `pnpm build:verification` / `pnpm preview:verification` | サンプルだけの検証用を `dist-verification/` に生成 / 確認                               |

- 同じ作業コピーで `pnpm test` を並行実行しないでください（`test-results/` や出力先を共有します）。
- 画面テストは確認用のスクリーンショットを `test-results/screenshots/`（Git管理外）に保存します。`output/` は過去の実装記録なので、テストから書き込まないでください（`unit-tests/screenshot-paths.test.mjs` が検査します）。
- 対象を絞ったテストは、単体なら `node --test unit-tests/<file>.test.mjs`、画面なら `pnpm build:verification` のあとに `pnpm exec playwright test tests/<file>.spec.ts` で実行します。
- 開発中の素早い確認は `pnpm lint && pnpm format:check && pnpm check && pnpm test:unit`、仕上げは必ず `pnpm verify` です。

## 本番用と検証用の分離

- 正式記事は `src/content/posts/`、表示確認用サンプルは `tests/fixtures/content/posts/` に置きます。
- 本番ビルドは正式記事だけ、検証用ビルド（`BLOG_BUILD_TARGET=verification`）はサンプルだけを読み込みます。現在の正式記事は0件です。
- 本番ビルドは常に下書きを除外します。仕様は [docs/specs/issue-66-build-targets.md](docs/specs/issue-66-build-targets.md) を参照してください。

## 機能マップ（読者から見える画面 → ファイル）

| 画面・URL                                               | ページ                                                | 主な部品・データ                                                                      | スタイル                   | テスト                                                                                                 |
| ------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------ |
| ホーム `/`                                              | `src/pages/index.astro`                               | `src/components/HomePage.astro`（`SiteHeader`・`Profile`・`ArticleList`）             | `src/styles/home.css`      | `tests/home.spec.ts`, `scripts/check-home.mjs`                                                         |
| ホームのページ送り `/page/<n>/`                         | `src/pages/page/[page].astro`                         | `HomePage.astro`                                                                      | `home.css`                 | `tests/home.spec.ts`                                                                                   |
| 月別アーカイブ `/archives/<yyyy-mm>/`                   | `src/pages/archives/[month].astro`                    | `HomePage.astro`                                                                      | `home.css`                 | `tests/home.spec.ts`                                                                                   |
| 記事詳細 `/posts/<記事パス>/`                           | `src/pages/posts/[...id].astro`                       | `src/layouts/Layout.astro`、`Profile`・`TableOfContents`・`ArticleTable`・`CodeBlock` | `src/styles/article.css`   | `tests/article.spec.ts`, `tests/sample.spec.ts`                                                        |
| タグ一覧 `/tags/`                                       | `src/pages/tags/index.astro`                          | `src/components/TagPage.astro`                                                        | `src/styles/tags.css`      | `tests/tags.spec.ts`, `scripts/check-tags.mjs`                                                         |
| タグ別一覧 `/tags/<固定名>/`（ページ送り `/page/<n>/`） | `src/pages/tags/[tag]/[...page].astro`                | `TagPage.astro`                                                                       | `tags.css`                 | `tests/tags.spec.ts`                                                                                   |
| プロフィール `/about/`                                  | `src/pages/about.astro`                               | `HomeLayout`・`SiteHeader`                                                            | `src/styles/about.css`     | `tests/about.spec.ts`                                                                                  |
| 404                                                     | `src/pages/404.astro`                                 | `HomeLayout`・`SiteHeader`                                                            | `src/styles/not-found.css` | `tests/not-found.spec.ts`                                                                              |
| RSS `/rss.xml`                                          | `src/pages/rss.xml.ts`                                | `src/utils/post-summary.mjs`                                                          | —                          | `tests/rss.spec.ts`, `scripts/check-rss.mjs`                                                           |
| サイトマップ `/sitemap.xml`・`/robots.txt`              | `src/pages/sitemap.xml.ts`・`src/pages/robots.txt.ts` | —                                                                                     | —                          | `scripts/check-sitemap.mjs`                                                                            |
| 共通レイアウト・ヘッダー・配色切替                      | —                                                     | `src/layouts/HomeLayout.astro`・`src/components/SiteHeader.astro`                     | `src/styles/global.css`    | `tests/common-design.spec.ts`                                                                          |
| 共有画像・検索向けメタ情報                              | —                                                     | `public/images/social-share.png`                                                      | —                          | `tests/social-share.spec.ts`, `scripts/check-social-metadata.mjs`, `scripts/check-search-metadata.mjs` |

その他の置き場所:

- 記事データ・並び順・タグ: `src/data/posts.ts`、`src/data/post-schema.mjs`、`src/data/tags.ts`、`src/utils/post-order.mjs`、`src/content.config.ts`、`src/config/post-loader.mjs`
- ビルド対象の切替: `src/config/build-target.mjs`、`scripts/run-astro-verification.mjs`、`astro.config.mjs`
- 画像・フォント: `public/images/`、`public/fonts/`
- CI と公開: `.github/workflows/ci.yml`、`scripts/ci-artifact.mjs`、`scripts/check-latest-main.mjs`、`scripts/check-production-artifacts.mjs`
- 仕様と検証記録: `docs/specs/`、公開手順: `docs/operations/publish.md`、記事テンプレート: `docs/templates/`

## ブランチと公開の流れ

1. `develop` を基点に作業ブランチを作り、`develop` 向けの PR を出します。
2. PR では GitHub Actions の `Checks`（Lint・整形・型・テスト・成果物検査）が動きます。
3. `develop` から `main` への PR をマージすると、`main` への push で `Deploy production` が本番公開します。

- `develop` や PR は公開されません。**常設のステージング（検証）環境はありません。** QA はローカルの `pnpm preview` / `pnpm preview:verification`、または CI が保存する成果物 `production-<sha>-...` を使います。
- AI チームは `main` へ直接マージ・push しません。`main` への反映は本番公開になるため、オーナーの判断に委ねます。
- `.github/workflows/ci.yml` は `scripts/check-ci-deployment.mjs` と `scripts/check-ci-order.mjs` が構造を厳密に検査しています（ジョブは `checks` と `deploy` の2つだけ、など）。変更するときはこれらの検査も更新が必要か確認してください。

## blog 固有のコーディング規約

- 整形は Prettier に任せます（4スペース、LF、末尾改行）。
- 説明のコメントは `pnpm lint` が拒否します（`comments/no-explanatory`、実装は `eslint-rules/no-explanatory-comments.mjs`）。説明文の無い JSDoc の型注釈（`@param`・`@returns`・`@type`）、ツールへの指示、ライセンス表記は書けます。
- 依存関係を追加するときはバージョンを固定し（`save-exact`）、`pnpm-lock.yaml` を更新します。
- 仕様を変えるときは、対応する `docs/specs/` の記述と矛盾しないか確認します。

## 完了の定義への追加条件

- [ ] `pnpm verify` が成功する（Lint・整形・型・全テスト・ビルド）
- [ ] `pnpm verify` のあとに、テストが作った差分が `git status --porcelain` に出ない
- [ ] 本番用と検証用の分離を崩していない（サンプルや下書きが本番ビルドに混ざらない）
