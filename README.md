# ai-agent-tools

HTML と Markdown、文字コード、公開前の検査。プロジェクトを問わず使う道具の置き場。

> 📅 作成: 2026-08-27 / 更新: 2026-12-24

[^^](../)

AI エージェントと人が、どのプロジェクトでも同じ手順で使う道具を 1 か所に集めたもの。**ドキュメントは HTML で書いて Markdown を生成する**、**ファイルは種類ごとに決まった文字コードと改行で置く**、**公開する前に機械で確かめる**、といった共通ルールの取り決めを、その場の判断に任せず道具で守れるようにする。

道具は `bin/` にあり、`bin/` は PATH に入っているので、どのプロジェクトからも名前だけで呼べる。**使い方は [TOOLS-USAGE](TOOLS-USAGE.md) にある。**

## 道具

| 道具 | 何のためにあるか |
|---|---|
| `html2md` | HTML を正として、GitHub で読むための Markdown を生成する。生成したあとにリンク ・ アンカー ・ 文言の食い違いを検査する |
| `check-markdown` | 生成した Markdown が GitHub 上で意図どおりに表示されるかを、GitHub のレンダラに投げて実物で確かめる |
| `check-public` | public のリポジトリに出す前に、個人名 ・ 実体パス ・ 認証情報などが混ざっていないかを機械で止める |
| `convert-encoding` | ファイルを種類ごとに決まった文字コードと改行へ、判断の余地なく変換する。判定できなければ書き換えない |
| `text` | SJIS ・ UTF-16 のファイルも壊さずに読む ・ 探す ・ 書き換える（Read ・ Grep ・ Edit ・ Write の代わり） |
| `psh` | PowerShell を呼び、出力を UTF-8 に直して流す |
| `less` | UTF-8 の出力を、化けずにページングして読む（`more` の代わり） |
| `psls` | プロセスを親子のツリーで一覧し、キーワードで絞り込む |
| `spawn-server` | HTTP で受けたコマンドを、同じユーザーのまま新しい窓で起動する（同じ PC からだけ） |
| `transcribe` | 音声を whisper.cpp で書き起こす。複数の音声を 1 回の起動でまとめて処理する |
| `convert-audio` | 音声の形式を ffmpeg で変える（WAV を mp3 にする等） |
| `history2html` | 会話ログ（etc/history/jsonl）から、伏せ字を掛けた公開用のページを作る |
| `safe-push` | 複数の場所から書き換えられるリポジトリを、commit ・ pull --rebase ・ push の一続きで、壊さずに GitHub と同期する |
| `cloud-session-start` | クラウドのセッションで、共通ルールと共有ツールを隣に置き、PATH と git の author を整える |

`bin/` にはほかに、このリポジトリの持ち主が使う起動用の cmd（`cc` ・ `cx` ・ `w` など）も置いている。

## フォルダの構成

| フォルダ | 中身 |
|---|---|
| `bin/` | 道具の入口。PATH に入れるのはここだけ |
| `src/` | 道具の本体。TypeScript（bun を優先し、無ければ node で動く）。`psh-rs/` は psh の Rust 版、`office-rs/` は office (Rust だけ)、`〜Cs/` は C# 版（突き合わせ用） |
| `tests/` | テストの入力と期待値 |
| `tools/` | ビルド（`20_build`）・テスト（`40_test`）・測定（`90_misc`） |
| `notes/` | このリポジトリを管理する資料（下の各章） |

## 目次

1. [調査](#1-調査)
2. [計画と仕様](#2-計画と仕様)
3. [課題](#3-課題)
4. [品質レビュー](#4-品質レビュー)
5. [ルールと手順](#5-ルールと手順)

## 1. 調査

| 資料 | 内容 |
|---|---|
| [ai-agent-tools の説明動画](notes/01_research/r261224-01-ai-agent-toolsの説明動画.html) | 道具の仕組みを、再生と選択のできる動画で説明する。呼び出し方 ・ 文字コード ・ 資料 ・ 公開前の検査 ・ 課題の管理 |
| [PowerShell 学習資料からの要求 (2026-08-29)](notes/01_research/r260829-01-PowerShell学習資料からの要求.md) | PowerShell 学習資料の変換器を html2md に置き換えるために、足りなかった機能と、図の扱いの論点 |
| [レビュー #649 全文](notes/01_research/i260908-04-review649.md) | html2md 全体のレビュー（2026-09-08）の原資料 |
| [失敗の振り返り (2026-10-14 〜 10-25)](notes/01_research/r261025-01-失敗の振り返り.md) | 会話の記録から AI の作業の失敗を拾い、共通ルールとフックに突き合わせて、ルール化の候補を挙げる |
| [失敗の振り返り (2026-11-11 〜 11-26)](notes/01_research/r261126-01-失敗の振り返り.md) | 前回の後の会話の記録から失敗を拾い、待受けの張り忘れ ・ 英語の混入 ・ 見張りの残りの確かめ ・ merge 中の commit の 4 件を候補に挙げる |
| [失敗の振り返り (2026-11-09 〜 11-11)](notes/01_research/r261111-01-失敗の振り返り.md) | 前回の後の会話の記録から失敗を拾い、選択肢の番号 ・ 英語の混入 ・ 外へ送る試験 ・ 試験を先に書く順 ・ 見張りの後始末の 5 件を候補に挙げる |
| [失敗の振り返り (2026-11-06 〜 11-09)](notes/01_research/r261109-01-失敗の振り返り.md) | 前回の後の会話の記録から失敗を拾い、空回りの cron ・ 全件試験の引数 ・ git add -A の 3 件を候補に挙げる |
| [html2md の処理系比較](tools/90_misc/bench-html2md/処理系比較-html2md.html) | 実際の HTML → Markdown 変換で、C# の exe と TypeScript 版の時間とメモリを測った |
| [check-public の処理系比較](tools/90_misc/bench-check-public/処理系比較-check-public.html) | 同じ検査を 6 つの処理系で書き、速さ ・ 事前の段 ・ 行数を測った |

処理系比較の 2 つは、測るための手順と一緒に `tools/90_misc/` に置いている。

## 2. 計画と仕様

| 資料 | 内容 |
|---|---|
| [html2md ツール共通化計画](notes/10_plan/html2md-plan.md) | 各プロジェクトに散在した変換スクリプトを 1 本にまとめるまでの段取りと、生成後の検査 |
| [html2md タグ対応仕様](notes/10_plan/html2md-tag-spec.md) | どのタグをどう変換するか。実測した結果と、まだ決まっていない論点 |
| [convert-encoding 仕様書](notes/10_plan/p260906-01-convert-encoding.md) | 文字コードの判定 ・ 変換の手順 ・ 終了コード ・ テストケース |
| [text ツール仕様書](notes/10_plan/p260907-01-text-tools.md) | read ・ find ・ edit ・ write の仕様。合言葉（digest）・組の判定 ・ 出力の形 |
| [SJIS ファイルの扱い方](notes/10_plan/p260908-01-sjis-file-handling.md) | cmd ・ bat を壊さず、差分を見ながら作成 ・ 修正 ・ 削除する手順の比較 |
| [check-public 計画](notes/10_plan/p260912-01-check-public.md) | public のリポジトリに出す前に、出してはいけないものが混ざっていないかを機械で止める |
| [bun への移植](notes/10_plan/p260912-02-bun移植.md) | C# の 3 本（convert-encoding ・ text ・ html2md）を TypeScript に移し、bun で走らせる |
| [less 計画](notes/10_plan/i260917-01-less.md) | UTF-8 の出力を DOS の `more` で受けると化ける問題を、UTF-8 で読めるページャーで解決する |
| [psls 計画](notes/10_plan/p260921-01-プロセス一覧.md) | プロセス一覧を、キーワードで絞り込みながら親子のツリーで表示する CLI ツール |
| [文字コード判定の改善 計画](notes/10_plan/i260929-01-文字コード判定.md) | UTF-8 と SJIS のどちらとも取れるバイト列を、読んだ結果の自然さで見分ける |
| [psh の Rust 化 計画](notes/10_plan/p260929-01-psh-rust.md) | psh を Rust の単体の exe にする。守る仕様 ・ 置き場 ・ テスト ・ 前後の比較 |
| [コマンド起動サーバ 計画](notes/10_plan/p260930-01-コマンド起動サーバ.md) | HTTP で受けたコマンドを、同じユーザーのまま新しい窓で独立したプロセスとして起動する |
| [transcribe 計画](notes/10_plan/i261012-01-transcribe-whisper-listen.md) | 音声ファイルを whisper.cpp で聞き取り、ファイルごとの書き起こしと JSON を出す |
| [convert-audio 計画](notes/10_plan/i261012-02-convert-audio-ffmpeg.md) | WAV 等の音声を ffmpeg で mp3 等に変える |
| [会話履歴ビューア 計画](notes/10_plan/p261014-01-会話履歴ビューア.md) | 会話ログ（JSONL）に伏せ字を掛け、外部のサイトに置ける静的なページにする |
| [応答の言語の検査 計画](notes/10_plan/p261014-02-応答の言語の検査.md) | AI の応答に英語の文が混ざったら、フックで差し戻す |
| [check-public の除外指定 計画](notes/10_plan/i261018-02-check-public-allow.md) | 公開前の検査の誤検出を、「このファイルの、この語に当たった、この項目だけ」の指定で外し、外した件数を出す |
| [safe-push 計画](notes/10_plan/i261018-01-safe-push.md) | 複数の場所から書き換えられるリポジトリを、commit ・ pull --rebase ・ push の一続きで、壊さずに GitHub と同期する |
| [xx コマンド 計画](notes/10_plan/p261027-01-xx.md) | 引数のコマンドを別プロセスで実行し、出力の文字コードを判定して UTF-8 で返す内部ツール |
| [text の書き戻しのバイナリ拒否 計画](notes/10_plan/i260911-01-textの書き戻しのバイナリ拒否.md) | text edit ・ text write --keep が、NUL を含むバイナリのファイルを書き換えないようにする |
| [HTML 新規則への対応 計画](notes/10_plan/p261031-01-html新規則への対応.md) | グラデーション ・ var() で塗る地の前に、色だけの地を直書きする。検査を足し、直す道具で既存の HTML を直す |
| [課題管理ツール 計画](notes/10_plan/p261103-01-課題管理ツール.md) | 課題を 1 件 1 ファイルで持ち、AI が読み書き・検索でき、人向けの HTML も生成する共有 CLI の案。保存方法の比較と、決めること (案の提示のみ) |
| [JSONL 二分探索ツール 計画](notes/10_plan/p261103-02-jsonl二分探索ツール.md) | 数百 MB のセッションログを、バイト位置と改行で時刻・位置から速く読む CLI の案。TypeScript と Rust。実測と、決めること (案の提示のみ) |
| [各プロジェクトの課題の移行 計画](notes/10_plan/p261105-01-各プロジェクトの課題の移行.md) | ほかのプロジェクトが、課題を 1 件 1 ファイルの形へ移す手順の案。このPC と、別の PC ・ クラウドの両方。決めること (案の提示のみ) |
| [過去課題の検索と類似課題の連携 計画](notes/10_plan/p261106-01-過去課題の検索と類似課題の連携.md) | 過去の課題・決定を全部新しい形へ移し、索引で似たものを引き、相互にリンクする案。決定番号の全面的な振り直しを含む。決まったこと 143〜151 (実装は承認後) |
| [決定の記録 計画](notes/10_plan/p261108-01-決定の記録.md) | 選択肢で決めたことを 1 件 1 ファイルで残す `issue decide` と、その検査。過去の決定の移行は次の段 |
| [render に決定を出す 計画](notes/10_plan/p261108-02-renderに決定を出す.md) | 記録した決定を、`issue render` の HTML で、課題の下と「計画の決定」の章に出す |
| [過去の決定の移行 計画](notes/10_plan/p261108-03-過去の決定の移行.md) | 資料と課題に散っている過去の決定を `issue decide migrate` で `decisions/` へ移す。失敗したら戻す |
| [番号の予約の共有 計画](notes/10_plan/p261109-01-番号の予約の共有.md) | 課題 ・ 決定 ・ 選択肢の番号の予約をホームの下に置き、worktree や別の clone の間でも重ならないようにする。`project-id.txt` を `project-uuid.txt` に改める |
| [決定の状態と choice next 計画](notes/10_plan/i261111-06-決定の状態とchoice-next.md) | 決定に「決めた ・ 仮に決めた ・ 答え待ち」の状態を持たせ、migrate がその状態で移せるようにする。choice next が決定の題の番号も数える |
| [office コマンド計画](notes/10_plan/i261218-01-officeコマンド.md) | Word ・ Excel ・ PowerPoint ・ PDF の文字を UTF-8 で出す Rust 製の共有 CLI。IFilter と pdftotext で読む |
| [prepare-test 計画](notes/10_plan/i261203-02-prepare-test.md) | 試験の前に、利用者が起動した fm.exe を止め、0 個になったことを確かめる共有 CLI。止めてよい exe は `etc/prepare-test.ini` の許可リストに書く |
| [text の .gitignore と --rename 計画](notes/10_plan/i261110-08-text-replaceのgitignoreとrename.md) | `text find` ・ `text replace` が .gitignore で外したものを読まないようにし、`--rename` でファイル名も置き換える |
| [番号の予約のキーを uuid にする 計画](notes/10_plan/i261110-01-番号の予約のキーをuuidにする.md) | 予約の置き場のキーを `uuid_<project_uuid>_<プロジェクト id>` にし、リポジトリの作成 ・ 改名 ・ id の変更で予約が割れないようにする |
| [環境変数の仕様](notes/50_spec/環境変数.md) | 道具が読む ・ 設定する ・ 消す環境変数の一覧。試験 ・ 計測のための変数は後半の章に分けてある |
| [less の折り返し](notes/50_spec/lessの折り返し.md) | 端末の桁数を超える行を、画面行に分けて数える規則と、[EOF] の出す場所。限界と、確かめていないこと |
| [cc ・ cx ・ ag の起動の仕様](notes/50_spec/起動の共通部.md) | フォルダの決め方、履歴があれば続き、窓の番人 (再起動)、ag-trusted。限界と、確かめていないこと |
| [課題ファイルの形と検査の仕様](notes/50_spec/課題ファイルの形と検査.md) | 課題を 1 件 1 ファイルで持つ形 (キー項目 ・ 件名 ・ project-id.txt) と、issue check の検査。まだ無いもの |
| [ag.cmd と起動の共通部 計画](notes/10_plan/i261101-02-ag-cmdと起動の共通部.md) | agy を起こす ag.cmd を足し、cc ・ cx ・ ag の「フォルダを決めて、履歴があれば続きで起動する」処理を 1 本の共通部にまとめる |
| [li の中の表を表のまま出す 計画](notes/10_plan/i261101-04-liの中の表を表のまま出す.md) | html2md が li の中の表を 1 行に潰さず、字下げした Markdown の表として出す |

## 3. 課題

これから解決することは、`notes/40_issues/items/` に 1 件 1 ファイルの Markdown で集めている。移行前の課題は [旧課題](notes/40_issues/issues-legacy.html) に残る。

## 4. 品質レビュー

| 資料 | 内容 |
|---|---|
| [HTML 品質レビュー](notes/80_quality_review/q261031-01-html品質レビュー.md) | 全 HTML ファイルおよびプロジェクト構成のルール適合性調査と詳細レビュー結果 |

## 5. ルールと手順

| 資料 | 内容 |
|---|---|
| [ローカルルール](notes/90_rules/local-rules.md) | このプロジェクトでだけ通る決めごと。共通ルールとの差と、踏んだ落とし穴 |
| [HTML クラス名の取り決め](notes/90_rules/html-class-rules.md) | html2md が読むクラス名。バッジ ・ callout ・ 表 ・ 図の書き方 |
| [開発の手順](notes/90_rules/development.md) | ツールを直すときに回すテスト、期待値の作り直し、ビルド |

[^^](../)
