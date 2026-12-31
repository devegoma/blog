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
- テスト: `node --test` の単体テスト（`unit-tests/`、一部は fast-check によるプロパティベーステスト）、Nodeスクリプトの検査（`scripts/check-*.mjs`）、Playwright（`tests/`、Chromium・Firefox × 1280/1920/390px）
- ホスティング: Cloudflare Pages（プロジェクト `blog`）。`main` への push で CI が検査済み成果物を公開します

## セットアップとコマンド

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox   # Linux では --with-deps を付ける
```

| コマンド                                                | 内容                                                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm verify`                                           | **完了判定用の一括チェック**。Lint → 整形チェック → 型チェック → `pnpm test` を順に実行 |
| `pnpm verify:ui`                                        | 検証用ビルドから主要画面の撮影と確認までを行い、`verify-ui-results/` に出力             |
| `pnpm lint`                                             | ESLint（`--max-warnings 0`）と `@emnapi/runtime` のプレリリース版の検出                 |
| `pnpm format` / `pnpm format:check`                     | Prettier で整形 / 整形を検査                                                            |
| `pnpm check`                                            | Astro / TypeScript の型チェック（※一括チェックではない）                                |
| `pnpm test`                                             | 単体・各種検査・本番/検証ビルド・Playwright を直列実行（2〜4分）                        |
| `pnpm test:feature-map`                                 | 機能マップに書いたパスと画面名が存在するかの検査（速い）                                |
| `pnpm test:unit`                                        | 単体テストのみ（速い）                                                                  |
| `pnpm dev`                                              | 正式記事と下書きの執筆用サーバー（http://localhost:4321/）                              |
| `pnpm build` / `pnpm preview`                           | 本番用を `dist/` に生成 / 確認                                                          |
| `pnpm build:verification` / `pnpm preview:verification` | サンプルだけの検証用を `dist-verification/` に生成 / 確認                               |

- 同じ作業コピーで `pnpm test` を並行実行しないでください（`test-results/` や出力先を共有します）。
- 画面テストは確認用のスクリーンショットを `test-results/screenshots/`（Git管理外）に保存します。`output/` は過去の実装記録なので、テストから書き込まないでください（`unit-tests/screenshot-paths.test.mjs` が、`tests/` の spec と補助ファイル、`playwright.config.ts` を検査します）。
- 対象を絞ったテストは、単体なら `node --test unit-tests/<file>.test.mjs`、画面なら `pnpm build:verification` のあとに `pnpm exec playwright test tests/<file>.spec.ts` で実行します。
- 開発中の素早い確認は `pnpm lint && pnpm format:check && pnpm check && pnpm test:unit`、仕上げは必ず `pnpm verify` です。

### プロパティベーステスト

記事の並び順・概要・日付の性質を、fast-check が作るランダムな入力で確かめます。対象は `unit-tests/*-properties.test.mjs` で、`pnpm test:unit` に含まれます。

- シードは実行のたびに変わります。失敗すると、`seed`、`path`、縮小した入力（`Counterexample`）が表示されます。
- 失敗を再現するには、表示された値を指定します。`FC_PATH` はテストごとに違うので、失敗したテストだけに絞ります。

    ```bash
    FC_SEED=<seed> FC_PATH=<path> node --test --test-name-pattern="<テスト名>" unit-tests/<file>
    ```

- 性質を足すときは `unit-tests/helpers/property.mjs` の `assertProperty` を使い、戻り値を必ず `return` か `await` します。忘れると、失敗がそのテストの結果になりません。

## 画面の検証と証拠

- 起動と検証用 CLI: `pnpm verify:ui`。検証用ビルド、プレビューの起動と停止、撮影、確認をまとめて行います。先に Chromium の導入が必要です。
- 機能マップ: 下の「機能マップ」。撮影する画面は `scripts/verify-ui.mjs` の `screens` にあり、機能マップの「撮る画面」と対応します。ページを増やしたら `screens` に加えます（漏れは `unit-tests/verify-ui.test.mjs` が検出します）。
- 証拠の保存先: `verify-ui-results/`（Git管理外）。実行のたびに前回の結果を消します。
    - `summary.md`: 画面ごとの結果と画像へのリンク
    - `results.json`: 同じ内容の機械向けデータ
    - `home-390-dark.png` など: Chromium の 1280px・390px × ライト・ダークで撮ったページ全体
- 失敗にする条件: 想定と違う HTTP ステータス、コンソールエラー（読み込めない画像などを含む）、横スクロールのはみ出し、ページを開けないこと。1件でもあれば 0 以外で終了します。ビルドや起動に失敗したときは一覧を作らず、原因を標準エラーに出します。
- ホームのページ送り `/page/<n>/` は、サンプルが10件以下で生成されないため撮影しません。操作（配色切替、目次、リンク移動など）と Firefox も対象外です。これらは `pnpm test` で確かめます。
- `dist-verification/` を作り直すので、同じ作業コピーで `pnpm test` やほかのビルドと並行実行しないでください。

画面に影響する変更では、次の手順で証拠を確かめます。

1. implementer は、最後の変更のあとに `pnpm verify:ui` を実行し、変更した画面の画像を開いて確かめます。報告には、終了コード、`summary.md` の場所、見た画像を書きます。
2. reviewer は、差分だけで画面の良し悪しを判断せず、`verify-ui-results/summary.md` を読みます。「生成時刻」が最後の変更より古いとき、または一覧が無いときは、`pnpm verify:ui` を実行し直します。
3. reviewer は、全行が成功していることを確かめ、変更に関係する画面の PNG を両方の幅と両方の配色で開き、受け入れ条件と照らします。結果が「成功」でも、見た目の正しさは画像で判断します。
4. reviewer は、`証拠:` の行に `summary.md` の結果と、開いた画像のファイル名を書きます。

## 本番用と検証用の分離

- 正式記事は `src/content/posts/`、表示確認用サンプルは `tests/fixtures/content/posts/` に置きます。
- 本番ビルドは正式記事だけ、検証用ビルド（`BLOG_BUILD_TARGET=verification`）はサンプルだけを読み込みます。現在の正式記事は0件です。
- 本番ビルドは常に下書きを除外します。仕様は [docs/specs/issue-66-build-targets.md](docs/specs/issue-66-build-targets.md) を参照してください。

## 機能マップ（読者から見える画面 → ファイル）

書き方: この節のバッククォートの中に書けるのは、`/` で始まる URL、リポジトリのルートからの完全なパス、撮る画面の名前の3つだけです。ファイル名だけの省略や、部品名だけの表記はできません。`scripts/check-feature-map.mjs`（pnpm test:feature-map、pnpm test に含む）が、存在しないパスと画面名を検出します。

「撮る画面」は、pnpm verify:ui が撮る画面の名前（`scripts/verify-ui.mjs` の screens にある name）です。画像は「名前-幅-配色.png」の形で保存されます。

### 画面

| 画面・URL                                               | ページ                                                | 主な部品・データ                                                                                                                                                          | スタイル                                       | テスト                                                                                                 | 撮る画面                                 |
| ------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| ホーム `/`                                              | `src/pages/index.astro`                               | `src/components/HomePage.astro`（`src/components/SiteHeader.astro`、`src/components/Profile.astro`、`src/components/ArticleList.astro`）                                  | `src/styles/home.css`                          | `tests/home.spec.ts`, `scripts/check-home.mjs`                                                         | `home`                                   |
| ホームのページ送り `/page/<n>/`                         | `src/pages/page/[page].astro`                         | `src/components/HomePage.astro`                                                                                                                                           | `src/styles/home.css`                          | `tests/home.spec.ts`                                                                                   | なし（サンプルが10件以下で生成されない） |
| 月別アーカイブ `/archives/<yyyy-mm>/`                   | `src/pages/archives/[month].astro`                    | `src/components/HomePage.astro`                                                                                                                                           | `src/styles/home.css`                          | `tests/home.spec.ts`                                                                                   | `archive`                                |
| 記事詳細 `/posts/<記事パス>/`                           | `src/pages/posts/[...id].astro`                       | `src/layouts/Layout.astro`、`src/components/Profile.astro`、`src/components/TableOfContents.astro`、`src/components/ArticleTable.astro`、`src/components/CodeBlock.astro` | `src/styles/article.css`                       | `tests/article.spec.ts`, `tests/sample.spec.ts`                                                        | `article`、`article-sample`              |
| タグ一覧 `/tags/`                                       | `src/pages/tags/index.astro`                          | `src/components/TagPage.astro`                                                                                                                                            | `src/styles/tags.css`                          | `tests/tags.spec.ts`, `scripts/check-tags.mjs`                                                         | `tags`                                   |
| タグ別一覧 `/tags/<固定名>/`（ページ送り `/page/<n>/`） | `src/pages/tags/[tag]/[...page].astro`                | `src/components/TagPage.astro`                                                                                                                                            | `src/styles/tags.css`                          | `tests/tags.spec.ts`                                                                                   | `tag`（1ページ目）                       |
| プロフィール `/about/`                                  | `src/pages/about.astro`                               | `src/layouts/HomeLayout.astro`、`src/components/SiteHeader.astro`                                                                                                         | `src/styles/about.css`                         | `tests/about.spec.ts`                                                                                  | `about`                                  |
| 404                                                     | `src/pages/404.astro`                                 | `src/layouts/HomeLayout.astro`、`src/components/SiteHeader.astro`                                                                                                         | `src/styles/not-found.css`                     | `tests/not-found.spec.ts`                                                                              | `not-found`                              |
| RSS `/rss.xml`                                          | `src/pages/rss.xml.ts`                                | `src/utils/post-summary.mjs`                                                                                                                                              | —                                              | `tests/rss.spec.ts`, `scripts/check-rss.mjs`                                                           | なし（画面ではない）                     |
| サイトマップ `/sitemap.xml`、`/robots.txt`              | `src/pages/sitemap.xml.ts`、`src/pages/robots.txt.ts` | —                                                                                                                                                                         | —                                              | `scripts/check-sitemap.mjs`                                                                            | なし（画面ではない）                     |
| 共通レイアウト・ヘッダー・配色切替                      | —                                                     | `src/layouts/HomeLayout.astro`、`src/components/SiteHeader.astro`                                                                                                         | `src/styles/global.css`、`src/styles/home.css` | `tests/common-design.spec.ts`                                                                          | 全画面                                   |
| 共有画像・検索向けメタ情報                              | —                                                     | `public/images/social-share.png`                                                                                                                                          | —                                              | `tests/social-share.spec.ts`, `scripts/check-social-metadata.mjs`, `scripts/check-search-metadata.mjs` | なし（画面に出ない）                     |

### 読者の操作

pnpm verify:ui は操作をせず、開いた直後の画面だけを撮ります。操作後の状態は「確かめるテスト」で確かめます。見た目を変えたときは、操作後の画面も自分で開いて撮ります。

| 操作                         | 関係するファイル                                                                                                                           | 確かめるテスト                                                                                                            | 撮る画面                                                                             | 操作後の状態                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 配色切替（ヘッダーのボタン） | `src/layouts/HomeLayout.astro`（切替と保存）、`src/components/SiteHeader.astro`（ボタン）、`src/styles/home.css`、`src/styles/article.css` | `tests/home.spec.ts`（切替、再訪時の保持、保存できない場合）、`tests/common-design.spec.ts`（全画面、端末の配色への追従） | 全画面。端末の配色を変えてライトとダークを撮る（ボタンは押さない）                   | ライトとダークが入れ替わり、ボタンの名前が「ライトモードに切り替える」「ダークモードに切り替える」の間で変わる。再読み込みしても選択が残る |
| 月別一覧の並べ替え           | `src/components/HomePage.astro`、`src/components/ArticleList.astro`、`src/styles/home.css`                                                 | `tests/home.spec.ts`（クリック、Enter、Space）                                                                            | `archive`。操作前の「↓ 新しい順」                                                    | ボタンが「↑ 古い順」に変わり、記事が日付の古い順に並ぶ。もう一度押すと戻る                                                                 |
| タグの折りたたみ             | `src/components/TagPage.astro`、`src/styles/tags.css`                                                                                      | `tests/tags.spec.ts`（タグを増やして、キーボードで開閉）                                                                  | `tags`。サンプルのタグが3件なので、開閉ボタンは写らない                              | タグがモバイルで3件、PCで10件を超えるとボタンが出る。押すと全件が出て「タグを折りたたむ」に変わり、もう一度押すと上限の件数に戻る          |
| コードのコピー               | `src/components/CodeBlock.astro`、`src/styles/article.css`                                                                                 | `tests/article.spec.ts`（押したあとの通知、JavaScript なしではボタンを隠す）。コピーされた中身を確かめるテストは無い      | `article`、`article-sample`。操作前の「コピー」ボタン                                | ボタンの横に「コピーしました」が3秒間出る。失敗したときは、選択してコピーするよう案内が出る                                                |
| 目次の追従                   | `src/layouts/Layout.astro`（追従の処理）、`src/components/TableOfContents.astro`、`src/styles/article.css`                                 | `tests/article.spec.ts`（スクロール、クリック、最下部、戻る・進む）                                                       | `article`、`article-sample`。先頭の見出しが選択された状態。390pxでは目次が閉じている | 読んでいる見出しの項目が強調される。項目を押すと見出しへ移動し、その項目が選択される。最下部では最後の項目が選択される                     |

### その他の置き場所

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
