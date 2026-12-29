# ai-agent-tools の開発の手順

ツールを直すときに回すテスト、期待値の作り直し、ビルド。使い方は [TOOLS-USAGE](../../TOOLS-USAGE.md) を見る。

> 📅 作成: 2026-09-29 / 更新: 2026-12-30

[^^](../../README.md) ／ [ローカルルール](local-rules.md)

## 目次

1. [テスト](#1-テスト)
2. [期待値（golden）の作り直し](#2-期待値goldenの作り直し)
3. [ビルド](#3-ビルド)

## 1. テスト

<strong>直したら全件を回す。</strong>個別のテストだけを通して先に進まない。

```shell
psh tools/40_test/run-all-tests.ps1
```

ダブルクリックなら `tools/40_test/run-all-tests.cmd`。1 本でも落ちれば終了コード 1 を返す。最後に `convert-encoding --check` でリポジトリ全体の文字コードと改行も見る。

`-Online` を付けると、このリポジトリに対する `check-markdown` ・ `check-contrast` も回す。`check-markdown` は GitHub の API (認証なしは 60 回/時) を、`check-contrast` はブラウザを使うため、既定では回さない。`-List` は走らせる試験の名前を出すだけで、実行しない。

```shell
psh tools/40_test/run-all-tests.ps1 -Online
```

### 何をどの処理系で回すか

| テスト | 回し方 |
|---|---|
| ps1 で書いたもの（html2md ・ convert-encoding ・ text） | 入口（`bin/`）を通して 1 回。bun があれば、`tools/40_test/runners/` の node 用の当て木を `-Target` に渡してもう 1 回 |
| ts で書いたもの | 入っている処理系（bun ・ node）すべてで回す |
| psh の Rust 版 | ビルドしてあれば、`PSH_TEST_TARGET` に exe を渡して、bun と node の両方から呼ぶ。ビルドしていなければ「飛ばした」と表示する |
| HTML のルール | `check-html-rules.ts`。このリポジトリの HTML が共通ルール（戻るリンク ・ 目次 ・ 日付 ・ README からのリンク ・ グラデーションや `var()` の地の前の、色だけの地の直書き等）に沿っているか。地の直書きが足りないときは、`node tools/40_test/fix-html-bg.ts --all` で足す（冪等。`--dry-run` で件数だけ見られる） |
| 型チェック | `tsc --noEmit`。bun も node も型を見ないため、ここでしか食い違いが出ない |

> [!IMPORTANT]
> <strong>優先するランチャーがあると、もう一方は 1 ケースも通らない。</strong>入口は bun を優先するので、bun のある環境では node で回らない。node でも動くことは、当て木で別に確かめている（ローカルルール「優先するランチャーがあると、もう一方は 1 ケースも通らない」）。

### 別の実装に当てる

テストは既定で入口（`bin/`）を試す。別の実装を試すときは名指しする。

```shell
# psh の Rust 版に当てる
PSH_TEST_TARGET="$(pwd -W)/src/psh-rs/target/release/psh.exe" node tools/40_test/run-psh-tests.ts
# ui-lock の Rust 版に当てる (TS 版とロックを取り合えることも見る)
UI_LOCK_TEST_TARGET="$(pwd -W)/src/ui-lock-rs/target/release/ui-lock.exe" node tools/40_test/run-ui-lock-tests.ts
```

### 新しい試験には、始めに印を付ける

**ts の試験は、最初の `import` を `import './test-mark.ts';` にする。**「試験中」の印が付き、置き場を渡し忘れた道具が、本物の置き場に書く前に止まる。ps1 の試験は `test-mark.ps1` を使う。付け忘れは `run-test-place-tests.ts` が不合格にする。くわしくは [環境変数](../50_spec/環境変数.md) の「試験中の印」。

### オプションの書式

<strong>道具の言語で決める。</strong>TypeScript ・ Rust の道具は Unix 形式（`--path` ・ `-r`）で、古い `-Path` 形式も受ける。**ps1 のスクリプトは PowerShell 形式**（`run-all-tests.ps1 -Online`）で、Unix 形式には寄せない。`--online` は PowerShell では位置引数として読まれるため、寄せるには引数を自前で読み替える必要があり、`CmdletBinding` の検査も効かなくなる。

### src/ を直す前に、試験を変えたかを知らせるフック

<strong>`src/` を Edit ・ Write する前に、`tools/40_test/` か `tests/` に未 commit の変更 (新しいファイルも含む) が無ければ、「試験を先に」と知らせる。</strong>止めはしない (課題 i261111-04 ・ 決定 266-A ・ 267-A)。共通ルール「テストを先に書く」を、直す前に思い出させるため。フック本体は `tools/10_setup/remind-test-first.ts`、登録は `.claude/settings.json` の `PreToolUse` (`$CLAUDE_PROJECT_DIR` から相対で指す)。試験は `run-remind-test-first-tests.ts`。

<strong>体裁 ・ コメント ・ 資料だけの直しにも知らせが出る。</strong>フックは見分けられないので、その場合はそのまま進めてよい。試験を commit したあとは差分が無くなるので、次の `src/` の編集で、また知らせが出る。

## 2. 期待値（golden）の作り直し

html2md のテスト（`tools/40_test/run-tests.ps1`）は、変換した結果が `tests/golden/` に置いた期待値と**完全に一致すること**を見る。出力そのものだけでなく、終了コードと検査の指摘（★ の行）も固定している。

出力を変える修正を入れたときは、**差分を目で確かめてから**作り直す。

```shell
psh tools/40_test/run-tests.ps1 -UpdateGolden              # すべて
psh tools/40_test/run-tests.ps1 -Case anchor-badge -UpdateGolden  # 1 ケースだけ
```

> [!WARNING]
> <strong>確かめずに作り直すと、担保が無くなる。</strong>期待値は実装の出力から作られるので、実装が何を出しても通る。新しいケースは、期待値を手で書いてから実装する（共通ルール「テストを先に書く」）。

## 3. ビルド

<strong>TypeScript 版はビルドが要らない。</strong>bun ・ node がソースをそのまま走らせる。ビルドが要るのは次のものだけで、入口は `tools/20_build/` にある。

| 作るもの | 入口 | 出力先 |
|---|---|---|
| psh の Rust 版 | `build-psh-rs.cmd` | `src/psh-rs/target/release/psh.exe` |
| ui-lock の Rust 版 | `build-ui-lock-rs.cmd` | `src/ui-lock-rs/target/release/ui-lock.exe` |

**入口の名前はツール名と処理系で付ける**（`build-<ツール>-<処理系>.cmd`）。どれを作る入口か、名前で分かる。exe はどれも git に含めない。

### Rust 版

`cargo` が要る。psh の入口（`bin/psh.cmd` ・ `bin/psh`）は、exe があればそれを使い、無ければ TypeScript 版に落ちる。

[^^](../../README.md)
