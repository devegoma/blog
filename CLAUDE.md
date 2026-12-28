# CLAUDE.md — devegoma/blog

本人が学習の記録を執筆・公開する個人ブログです。このファイルは、AI開発チーム（オーケストレーターとサブエージェント）がこのリポジトリで作業するときの手引きです。
用語は [CONTEXT.md](CONTEXT.md) と [docs/GLOSSARY.md](docs/GLOSSARY.md)、Issueの扱いは [AGENTS.md](AGENTS.md) と `docs/agents/` に従います。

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
- `pnpm test` は `output/` 配下のスクリーンショットを上書きします。意図した変更でなければ `git checkout -- output` で戻し、コミットに含めないでください。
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

## AI開発チームの役割

GitHub Issue がタスクの待ち行列です。Grok Bot 側の開発マネージャーが Issue を読み、`claude -p` でこのリポジトリの Claude Code を起動します。

メインの Claude Code セッションが**オーケストレーター**となり、`.claude/agents/` のサブエージェントに順番に作業を渡します。

1. **test-writer（Red）**: Issue の受け入れ条件から失敗するテストだけを書く。実装ファイルは変更しない。
2. **implementer（Green / Refactor）**: テストが通るまで実装し、そのあと整理する。
3. **reviewer（読み取り専用）**: 差分を Issue と照らしてレビューし、`判定: 合格` か `判定: 差し戻し` を返す。

オーケストレーターの手順:

1. Issue の本文・コメント・ラベルを読み、受け入れ条件を箇条書きにする。曖昧で判断できない場合は実装せず、確認事項として報告する。
2. test-writer → implementer → reviewer の順に委譲する。差し戻しは implementer（必要なら test-writer）に戻し、**最大3往復**まで。解消しなければ状況を報告して止める。
3. 最後に自分で `pnpm verify` を実行し、成功を確認する。
4. 変更をコミットし、結果（変更点、追加したテスト、`pnpm verify` の結果、reviewer の判定）を報告する。PR の作成やマージは、指示された場合だけ行う。

テストが不要な変更（文書のみ等）では test-writer を省略できますが、理由を報告に書いてください。

## フック（機械的な強制）

`.claude/settings.json` のフックが次を強制します。

- `PreToolUse`: test-writer は `tests/` と `unit-tests/` 以外への書き込みを拒否されます。reviewer はファイル編集と、書き込みを伴うシェルコマンドを拒否されます。
- `Stop` / `SubagentStop`: 応答を終えるとき `pnpm lint && pnpm format:check && pnpm check` を実行し、失敗すると終了できず修正を求められます（test-writer は対象外）。

フックは補助です。最終判定は `pnpm verify` と CI の `Checks` です。

## コーディング規約

- 整形は Prettier に任せます（4スペース、LF、末尾改行）。
- 既存の書き方・命名・構成に合わせ、関係ない整形やリファクタリングを混ぜないでください。
- 文書・コメント・テスト名・コミットメッセージは日本語を基本とします（既存の慣習に合わせる）。
- 依存関係を追加するときはバージョンを固定し（`save-exact`）、`pnpm-lock.yaml` を更新します。不要な依存は追加しません。
- 仕様を変えるときは、対応する `docs/specs/` の記述と矛盾しないか確認します。
- 秘密値（トークン等）をファイル・ログ・コミットに書きません。`.env` はコミットしません。
- テストを通すために、テストや検査スクリプトの期待値を弱めたり、テストを削除・skip したりしないでください。

## 完了の定義

- [ ] Issue の受け入れ条件を満たしている
- [ ] 変更を検証するテストがある（バグ修正なら再発を検出できるテスト）
- [ ] `pnpm verify` が成功する（Lint・整形・型・全テスト・ビルド）
- [ ] reviewer の判定が `合格`
- [ ] `output/` など意図しない差分が残っていない（`git status` で確認）
- [ ] サイトの内容や挙動を、Issue の範囲を超えて変えていない
