# ai-agent-tools を他のプロジェクトから使う

HTML と Markdown、文字コード、公開前の検査。自プロジェクトには何もインストールしない。

> 📅 作成: 2026-09-04 / 更新: 2027-01-03

[^^](README.md) ／ [タグ対応仕様](notes/10_plan/html2md-tag-spec.md) ／ [クラス名の取り決め](notes/90_rules/html-class-rules.md)

## 目次

1. [使えるコマンド](#1-使えるコマンド)
2. [html2md で変換する](#2-html2md-で変換する)
3. [検証する](#3-検証する)
4. [文字コードと改行を直す](#4-文字コードと改行を直す)
5. [文字コードを問わず読む・探す・書く（text）](#5-文字コードを問わず読む探す書くtext)
6. [PowerShell を呼ぶ（psh）](#6-powershell-を呼ぶpsh)
7. [ページングして読む（less）](#7-ページングして読むless)
8. [プロセス一覧を見る（psls）](#8-プロセス一覧を見るpsls)
9. [HTTP で受けたコマンドを新しい窓で起動する（spawn-server）](#9-http-で受けたコマンドを新しい窓で起動するspawn-server)
10. [クラウドのセッションを準備する（cloud-session-start）](#10-クラウドのセッションを準備するcloud-session-start)
11. [音声を書き起こす（transcribe）](#11-音声を書き起こすtranscribe)
12. [音声の形式を変える（convert-audio）](#12-音声の形式を変えるconvert-audio)
13. [会話ログから公開用のページを作る（history2html）](#13-会話ログから公開用のページを作るhistory2html)
14. [リポジトリを壊さずに GitHub と同期する（safe-push）](#14-リポジトリを壊さずに-github-と同期するsafe-push)
15. [課題を管理する (issue)](#15-課題を管理する-issue)
16. [画面を使う作業を 1 つずつにする（ui-lock）](#16-画面を使う作業を-1-つずつにするui-lock)
17. [試験の前にアプリを止める（prepare-test）](#17-試験の前にアプリを止めるprepare-test)
18. [Office 文書と PDF を読む（office）](#18-office-文書と-pdf-を読むoffice)

## 1. 使えるコマンド

<strong>このプロジェクトの `bin/` フォルダが PATH に入っている。パスを書かずに名前だけで呼べる。</strong>自プロジェクトに何かをインストールする必要はなく、ランチャーを置く必要もない。

| コマンド | 何をするか |
|---|---|
| `html2md` | HTML から Markdown を生成し、そのまま検査する |
| `check-markdown` | 生成した Markdown が **GitHub 上で意図どおりに表示されるか**を実測する |
| `convert-encoding` | ファイルの文字コードと改行を、**ファイルの種類ごとに決められた形へ**変換する |
| `text` | SJIS・UTF-16 でも壊さず**読む・探す・編集する・書く**（Read・Grep・Edit・Write の代わり） |
| `check-public` | 公開前に、**外に出してはいけないもの**が混ざっていないかを見る |
| `psh` | PowerShell を呼び、出力を **UTF-8 に直して流す**（「PowerShell を呼ぶ（psh）」） |
| `less` | UTF-8 セーフなページャー。DOS の `more` の文字化けを避ける（「ページングして読む（less）」） |
| `psls` | プロセス一覧をツリー表示する。物理メモリ使用量・キーワード絞り込み付き（「プロセス一覧を見る（psls）」） |
| `ui-lock` | 画面 ・ マウス ・ キーを使う作業を、全プロジェクトで 1 つずつにする（「画面を使う作業を 1 つずつにする（ui-lock）」） |
| `prepare-test` | 試験の前に、許可リスト (`etc/prepare-test.ini`) にある**アプリを止めて 0 個にする**（「試験の前にアプリを止める（prepare-test）」） |
| `office` | Word ・ Excel ・ PowerPoint ・ PDF の**文字を UTF-8 で出す**（「Office 文書と PDF を読む（office）」） |
| `spawn-server` | HTTP で受けたコマンドを、同じユーザーのまま**新しい窓で起動する**（「HTTP で受けたコマンドを新しい窓で起動する（spawn-server）」） |
| `transcribe` | 音声を whisper.cpp で**書き起こす**。複数の音声を 1 回の起動でまとめて処理する（「音声を書き起こす（transcribe）」） |
| `convert-audio` | 音声の形式を ffmpeg で**変える**（WAV を mp3 にする等）（「音声の形式を変える（convert-audio）」） |
| `history2html` | 会話ログ（`etc/history/jsonl`）から、**伏せ字を掛けた公開用のページ**を作る（「会話ログから公開用のページを作る（history2html）」） |
| `safe-push` | 複数のセッション ・ PC ・ クラウドから書き換えられるリポジトリを、**commit → pull --rebase → push の一続きで、壊さずに** GitHub と同期する（「リポジトリを壊さずに GitHub と同期する（safe-push）」） |
| `issue` | 課題を 1 件 1 ファイルで持ち、**立てる・状態を変える・検査する・旧方式から移す** (「課題を管理する (issue)」) |
| `cloud-session-start` | クラウドのセッションで、**共通ルールと共有ツールを隣に置き、PATH と git の author を整える**（「クラウドのセッションを準備する（cloud-session-start）」） |

`check-markdown` は<strong>推測せず実物で判定する。</strong>Markdown を GitHub のレンダラに投げ、実際に返る HTML を見る。ローカルの理屈と実物の表示は一致しないことがある。

HTML の文字色と背景色が読める組み合わせかを確かめる `check-contrast` は、PlayWright 共有環境へ一本化した（課題 i260922-02）。このプロジェクトからは削除済み。

### 中身が TypeScript に変わった（2026-09-12）

**どれも TypeScript で書いてある。**`html2md` ・ `text` ・ `convert-encoding` は C# の exe から、`check-markdown` は PowerShell から移した。`psh` ・ `check-public` は最初から TypeScript である。`psh` には Rust 版もあり、ビルドしてあればそちらが使われる（「PowerShell を呼ぶ（psh）」）。

呼び出し方・出力の中身は変えていない。**使う側の書き換えは要らない**（`check-〜` のオプションだけ `--` へ寄せたが、古い形も受ける）。

| 項目 | 前（C# の exe） | 後（TypeScript） |
|---|---|---|
| 実体 | `html2md.exe` | `html2md` ・ `html2md.cmd` から `src/html2md/main.ts` |
| 実行に要るもの | なし（単体で動く） | **`bun` か `node`**（bun を優先） |
| 標準出力の文字コード | CP932 | **常に UTF-8** |
| Bash から呼んだとき | **日本語が化ける** | 化けない |

**残した C# 版も UTF-8 で出すように直した**ので、いまはどれを呼んでも標準出力は UTF-8 である。

> [!IMPORTANT]
> <strong>素の PowerShell 5.1 から呼ぶと化ける。</strong>5.1 は標準出力を CP932 として読むため、UTF-8 で出す側と打ち消し合わない（実測で `→` が壊れた）。受け手側に 1 行置いて揃える。**`psh` 経由なら要らない**（「PowerShell を呼ぶ（psh）」）。
> ```powershell
> [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
> ```

## 2. html2md で変換する

### 基本

プロジェクトのフォルダで実行する。**既定では root の `README.html` と `notes/` 配下を変換する。**

```powershell
html2md --root .                          # 既定（README.html と notes/）を変換する
html2md --root . --dir docs --dir notes   # docs/ も対象に加える
html2md --root . --dry-run                # 書き出さず、結果と指摘だけ見る
```

| オプション | 既定 | 内容 |
|---|---|---|
| `--root <パス>` | カレントフォルダ | 対象のプロジェクトフォルダ |
| `--dir <名前>` | `notes` | 探索するフォルダ。複数回指定できる |
| `--exclude <名前>` | `index.html` | 変換しないファイル名。複数回指定できる |
| `--extra <名前>` | — | ルート直下の追加ファイル。複数回指定できる |
| `--no-readme` | — | ルート直下の `README.html` を対象から外す |
| `--dry-run` | — | 書き出さず、変換結果と検査結果だけを表示する |
| `--help` | — | 説明を表示する |

終了コードは `0`＝指摘なし、`1`＝指摘あり、`2`＝引数や対象の誤り。

`--exclude` の既定で `index.html` を外しているのは、`README.html` へのリダイレクト専用のページで本文を持たないため。

生成する `.md` と切り出した `.svg` は、<strong>BOM 無しの UTF-8 ＋ LF で書く。</strong>共通ルールが置く `.editorconfig` ・ `.gitattributes` の宣言（`.md` は LF）に合わせてある。元の HTML が CRLF でも、生成物は LF になる。

> [!WARNING]
> <strong>`docs/` を持つプロジェクトは `--dir docs` を忘れない。</strong>付けずに実行すると `docs/` が変換されないまま、そこへのリンクだけが残る。`docs/` の HTML へのリンクは `.html` のまま出るので壊れはしないが、Markdown 側から `docs/` の内容に到達できなくなる。

### ルート直下の README 以外を変換する

ルート直下は `README.html` だけを見る。**ほかのファイルは `--extra` で名指しする。**

```powershell
html2md --root . --extra TOOLS-USAGE.html
```

この文書自身もこの形で生成している。名指しにしているのは、**作業用に置いた HTML まで拾わないため。**

### HTML の書き方

変換に使うクラス名は[クラス名の取り決め](notes/90_rules/html-class-rules.md)に合わせる。<strong>プロジェクトごとに違う名前を使わない。</strong>どのタグがどう変換されるかは[タグ対応仕様](notes/10_plan/html2md-tag-spec.md)にある。

**リンクは常に `.html` と書く。**`.md` への置き換えは html2md が行う。HTML 側で先取りして `.md` と書くと、HTML のリンクが壊れたまま Markdown 側だけ正しくなり、気づきにくい。

### 章一覧を表にする（chapters）

カード風に並べた章一覧は、`ul` に `chapters` を付けると 3 列の表になる。<strong>`data-columns` は必須。</strong>表の見出し文言は HTML に書かれたものしか使えないため、無いと変換が止まる。

```html
<ul class="chapters" data-columns="部,タイトル,内容">
	<li><a href="docs/01-背景.html">
		<span class="part">第1部 基礎編</span>
		<span class="ttl">01. PowerShell の生まれた経緯</span>
		<span class="desc">DOS・Bash・Node.js と比較しながら、何を解決する道具なのかを掴む</span>
	</a></li>
</ul>
```

詳しいクラス名は[クラス名の取り決め](notes/90_rules/html-class-rules.md)を参照。

### 変換対象から外す

外し方は 3 通り。**何を外したいかで選ぶ。**

| 外すもの | 書き方 |
|---|---|
| ページ全体 | `head` に `<meta name="md-skip">` を置く |
| 要素だけ | その要素に `class="md-skip"` を付ける |
| ファイル名で | `--exclude <名前>` を渡す。**効くのは `--dir` で探したファイルだけ**で、`README.html` と `--extra` で名指ししたものは素通りする |

ページ全体を外すのは、変換すると構造が失われるものに使う。ログのように機械が書き足すページが該当する。

`details` は既定でタグのまま出る。GitHub が解釈するので畳みが効く。**畳むより見出しが要るページには `class="md-flat"` を付ける。**`summary` が見出しになり、中身はその配下の本文になる。課題の一覧のように 1 件ずつ引くものに向く。

外したページへのリンクは、<strong>拡張子を置き換えず `.html` のまま残る。</strong>除外の判定は html2md が行うので、書き手は常に `.html` と書けばよい。

> [!NOTE]
> GitHub はリポジトリ内の `.html` をレンダリングせず<strong>ソース表示にする。</strong>畳みは効かないが、中身には到達できる。

### Markdown を直接編集しない

<strong>HTML を正とし、Markdown は生成物として扱う。</strong>生成された `.md` を直しても次回の実行で上書きされる。内容を変えるときは HTML を直して再実行する。

### 更新日は HTML 側で直す

Markdown の日付は変換で引き継がれる。**個別に管理しない。**

### 指摘と警告は別物

| 印 | 意味 | 終了コード |
|---|---|---|
| ★ | 指摘。直す必要がある（リンク切れ・HTML に無い文言など） | `1` |
| ▲ | 警告。判断に委ねる（更新日が古い可能性など） | `0` |

「更新日が古い可能性」は<strong>体裁だけの変更なら直さなくてよい。</strong>本文を書き換えた日を書く決まりのため、警告に留めている。

### SVG は独立ファイルに切り出される

インライン SVG は `images/` に書き出され、`![](images/xxx.svg)` で参照される。**GitHub は Markdown 内のインライン SVG をサニタイズで除去するため。**

切り出すとき `var(--accent)` のような CSS 変数は実際の値に置き換わる。<strong>章ごとに色が違うので、その図がどの章にあるかを見て解決する。</strong>解決できない変数はそのまま残る。

## 3. 検証する

### Markdown が GitHub で崩れていないか

```shell
check-markdown . --recurse
```

Markdown を GitHub のレンダラに投げ、返る HTML に `**` が記号のまま残っていないかを見る。**日本語では `**` が強調にならないことがある**（前後の文字で開閉が決まる）。html2md は該当箇所を `<strong>` に置き換えるが、実物で確かめるのはこちら。

認証なしは 60 回/時。トークンがあれば 5000 回/時になる。**トークンは引数で受けない** (シェルの履歴やプロセスの一覧に残るため。234-A)。環境変数 `GITHUB_TOKEN` ・ `GH_TOKEN` か、`gh auth token` から読み、読み先の名前だけを出す。`--token` を渡すと終了コード 2。

<strong>送り先は、環境変数 `CHECK_MARKDOWN_ENDPOINT` で差し替えられる (試験用。i261111-03 の 265-A)。</strong>試験が、本物の GitHub の API へ md を送らずに、送る経路 (問題なし ・ `**` が残る ・ HTTP エラー) を通すための口。**差し替え先はローカル (`127.0.0.1` ・ `localhost` ・ `::1`) の `http` / `https` だけ**で、それ以外は何も送らずに終了コード 2。外のサーバーへ向けて、本文やトークンを送らせないため。<strong>差し替え先にはトークンを付けず、`gh auth token` も呼ばない。</strong>未設定なら、これまでどおり GitHub に送る。

| 終了コード | 意味 |
|---:|---|
| 0 | 問題なし |
| 1 | 表示が壊れる箇所がある。該当箇所を前後 45 文字つきで出す |
| 2 | **検証できなかった**（レート制限・通信断など）。引数の誤り・パスが無い・`--token` を渡した、も 2 |

> [!IMPORTANT]
> <strong>2 を 0 と混同しない。</strong>2 は「問題なし」ではない。検証できていないのに問題なしと報告するのは、このツールが防ごうとしている誤りそのもの。

**オプションはどれも同じ形**（`--path` ・ `-p` ・ 名前を付けない対象）。以前は PowerShell 製で `-Path` 形式だったが、<strong>TypeScript へ移して `--` へ寄せた。</strong>古い形も当面は受ける。

移す前の PowerShell 版は `check-markdown-ps.ps1` として残してある。**突き合わせ用で、ふだん呼ぶものではない。**

### 公開前に、出してはいけないものが混ざっていないか

```shell
check-public                      # カレントのプロジェクトを見る
check-public --word-list _ng.txt  # 除外語リストを指定する
check-public --allow-list ng/allow.txt  # 誤検出を外す指定を、別の場所から読む
```

コミットは履歴に残る。<strong>一度上げたものを消すには履歴の書き換えが要る。</strong>上げる前に機械で見る。

終了コードは `0`＝指摘なし、`1`＝指摘あり、`2`＝引数や対象の誤り。

| 項目 | 見るもの | `--skip` |
|---|---|---|
| メールアドレス | 一般的なアドレスの形。`example.com` ・ `noreply@` は除く | `mail` |
| 実体パス | `C:\Users\` の直後が伏せ字でないもの | `path` |
| 認証情報 | `password` ・ `token` などに**値が続くもの** | `secret` |
| 異体字 | 日本語・英数字に混ざったキリル・ハングル | `script` |
| 除外語 | リストに書いた語。顧客名・案件名は式では見つけられない | `words` |
| git の author | `user.name` ・ `user.email` を本文から探す | `author` |

> [!CAUTION]
> <strong>当たった値そのものは画面に出さない。</strong>出力は会話ログや CI のログに残る。伏せるための道具が漏らす側にまわってはいけない。出るのはファイルと行番号、当たった項目だけ。

**見るのは git が追跡しているファイルだけ。**`.gitignore` で外したものは公開されないため、見れば必ず誤検出になる（除外語リスト自身がそこにある）。`--all` で全部を見られる。

#### 対象の決め方

<strong>拾う拡張子を並べる形にしていない。</strong>外すのは中身がテキストでないものだけ（画像・音声・書庫・実行ファイル・フォント・文書・データベース）で、**残りはすべて見る。**

- **拡張子を持たないファイルも見る**（`html2md` ・ `text` のような sh のランチャー）
- <strong>`.svg` も見る。</strong>図の中に文字が入る
- <strong>SJIS ・ UTF-16 も取りこぼさない。</strong>ここを外すと `cmd` ・ `reg` だけが検査されない状態になる
- <strong>文字コードを判定できないものも、UTF-8 として読めるなら見る。</strong>BOM 無しで日本語を含むファイルは UTF-8 とも SJIS とも読めて決まらない。`convert-encoding` は書き換えずに止めるが、**検査では逆で、読める形があるのに飛ばすと黙って漏れる**

> [!WARNING]
> <strong>拾う側を並べると、並べ忘れたものが黙って外れる。</strong>外れていることは出力を見ても分からない。実際に `.svg` 6 件と sh のランチャー 7 件が漏れていた（他プロジェクトからの指摘で判明）。

除外語リストは**先頭 `_` のファイルを既定にする**（`_public-ng-words.txt`）。リスト自体が機密になるため、共通ルールにより全階層が Git 管理外になる置き方を採る。<strong>リストが無ければ、その項目を飛ばしたことを画面に出す。</strong>黙っては通さない。

#### 誤検出を外す（check-public-allow.txt）

配布物のライブラリ等で、同じ誤検出が続くときは、**「このファイルの、この項目で、この語を含む行」だけ**を外せる。`--skip` は項目の全部（すべてのファイル）を外すので、本物の鍵まで見逃す。

```text
# パス                      項目     語
docs/js/lib/typescript.js   secret   scanner.
docs/js/lib/                mail     @example.
```

- **置き場は、プロジェクト直下の `check-public-allow.txt`。Git で管理する**（中身はパスと語だけで、秘密ではない。外す指定が履歴に残る）。`--allow-list <パス>` で差し替えられる。無ければ、いままでと同じ（黙って通す）
- 1 行に 1 指定。空白で「パス 項目 語」に分ける（語は行の残り全部）。`#` で始まる行と空行は読み飛ばす
- **パス**は、プロジェクトからの相対（`/` 区切り）。完全一致。**末尾が `/` のときは、そのフォルダの下すべて**（`vendor/` は `vendor-x/` に当たらない）。ワイルドカードは無い
- **項目**は `--skip` と同じ名前（`mail` ・ `path` ・ `secret` ・ `script` ・ `words` ・ `author`）
- **語**は、当たった行に含まれるときだけ外す（部分一致 ・ 大小を無視）。**語は空にできない**（ファイルと項目の全部を外してしまうため。誤りとして、終了コード 2 で止まる。何行目かを出す）
- 同じファイルでも、語を含まない行は外れない（本物の鍵は指摘される）。別のファイル ・ 別の項目も外れない

```text
  除外した指摘: 55 件
    docs/js/lib/typescript.js  [認証情報]  「scanner.」  53 件 (token 50 ・ secret 3)
    docs/js/lib/typescript.js  [メールアドレス]  「@example.」  2 件
  ⚠️ 使われていない除外の指定: docs/old.js  [メールアドレス]  「foo」
=== 指摘はありません (除外 55 件) ===
```

- <strong>外した件数を、合計と指定ごとに出す。</strong>1 つの指定で外れた件数が多すぎないか、想定外のキーワード（`secret` 等）が混ざっていないかを見る。`[認証情報]` には、当たったキーワードの内訳（件数の多い順）が付く
- 1 件も外していない指定には、⚠️ を出す（古くなっている）。終了コードは変えない。外した分は、指摘の件数にも終了コードにも数えない
- 出す語は、設定ファイルに書いた語と、規則に決まっているキーワードだけ。**検査したファイルの中身は出さない**

### 既定で除外するフォルダがある

`check-markdown` は、<strong>次のフォルダを既定で対象から外す。</strong>外した件数は「除外 N 件」と画面に出る。対象が思ったより少ないときはここを疑う。**git の管理下では、`.gitignore` で外した md も GitHub へ送らない** (242-A。「.gitignore で外した N 件」と出る)。名指ししたファイルは送る。

| ツール | 既定の除外 |
|---|---|
| `check-markdown` | `tmp` ・ `etc` ・ `node_modules` ・ `.git` |

`-Exclude` に正規表現を渡すと差し替えられる。**足すのではなく置き換わる**ので、既定の分も要るなら書き足す。

## 4. 文字コードと改行を直す

Windows で扱うファイルは種類ごとに求められる形式が違う。**用途名を渡せば、文字コードと改行の組み合わせを覚えなくて済む。**

```powershell
convert-encoding tools/80_ops/foo.ps1 --to ps1
convert-encoding tools/80_ops/foo.cmd --to cmd
convert-encoding notes/memo.html      --to html
```

### 用途名

| 用途名 | 文字コード | 改行 |
|---|---|---|
| `ps1` | UTF-8 BOM 付き | CRLF |
| `cmd` `bat` | SJIS（CP932） | CRLF |
| `reg` | UTF-16 LE ＋ BOM | CRLF |
| `html` | UTF-8 BOM 付き | LF |

### 文字コード名でも書ける

用途名の代わりに `utf8` `utf8bom` `sjis` `utf16le` `utf16be` を渡せる。`/` の後ろに `lf` か `crlf` を足すと改行も指定できる。

```powershell
convert-encoding foo.txt --to sjis        # 文字コードだけ変える
convert-encoding foo.txt --to sjis/crlf   # 文字コードと改行
convert-encoding foo.txt --to /crlf       # 改行だけ変える
convert-encoding foo.txt --info           # いまの状態を見るだけ
convert-encoding foo.cmd --read           # 中身を UTF-8 で出す
convert-encoding foo.cmd --dump           # 中身を 16 進で出す
```

### フォルダをまとめて見る（--info と --check）

`--info` と `--check` は**フォルダも受ける**。その下を再帰して 1 ファイルずつ見る。書き込みはしない。

```powershell
convert-encoding . --info    # 全件を出す。終了コードは常に 0
convert-encoding . --check   # 規約に合わないものだけ。あれば 1
```

```text
tools/40_test/run-tests.ps1  utf8bom+lf  → ps1 は utf8bom+crlf
notes/10_plan/plan.html      utf8+lf     → html は utf8bom+lf

=== 2 件が規約に合いません ===
```

**あるべき組は拡張子で決まる。**`ps1` は BOM 付き UTF-8 ＋ CRLF、`cmd` ・ `bat` は SJIS ＋ CRLF、`reg` は UTF-16 LE ＋ CRLF、`html` ・ `htm` は BOM 付き UTF-8 ＋ LF。**そのほかは BOM 無し UTF-8**（`.editorconfig` の `[*]`）。

**改行は、規約を置いた拡張子だけ見る。**`md` ・ `js` ・ `mjs` ・ `ts` ・ `json` ・ `css` ・ `cs` ・ `go` ・ `rs` ・ `yml` ・ `sh` ・ `svg` ・ `xml` 等は LF。**`txt` ・ `log` ・ `csv` のような、規約を置いていないものは問わない**（`.gitattributes` の `* text=auto eol=lf` で git 側は LF に揃うため、作業ツリーまで縛らない）。**文字コードは git が変換しないので、拡張子によらず見る。**

<strong>改行が混ざっていれば、それだけで規約に合わない。</strong>単独の CR も同じ。<strong>これは拡張子によらず見る。</strong>改行がまったく無いファイルは合っている扱い。

> [!TIP]
> <strong>表示する組と改行の名前は、`--to` ・ `--from` に書く綴りと同じ小文字。</strong>出た名前をそのまま指定へ渡せる（`text` も同じ）。**非 ASCII を含まないファイルは `ascii` と出す**——`utf8` と `sjis` でバイト列が同じで区別できないため。**組が増えたわけではない**ので `--from ascii` は受けない。

既定で `tmp` ・ `etc` ・ `node_modules` ・ `.git`、**先頭 `_` のファイルとフォルダ**、バイナリを見ない。`--include` で絞り、`--exclude` ・ `--exclude-dir` で既定に足す（カンマ区切りで複数書ける）。`.gitignore` は読まない。

```powershell
convert-encoding . --check --include "*.ps1,*.cmd"
convert-encoding . --info  --exclude-dir "dist,_releases"
```

> [!TIP]
> <strong>テストの最後に置くと、編集の道具が落とした BOM や改行をその場で拾える。</strong>このリポジトリでは `tools/40_test/run-all-tests.ps1` が全テストのあとに `--check` を回し、違反があれば全体を失敗にしている。

### cmd・bat を作る・直す・消す（Windows）

SJIS の cmd・bat は、**標準ツールで書く／編集して差分を見てから、SJIS 化する**。編集は UTF-8 の状態で標準 Edit / Write に任せると、ハーネスのきれいな差分が得られる。

```powershell
# 作成: 標準 Write で書く → 変換
convert-encoding foo.cmd --to cmd

# 修正: UTF-8 化 → 標準 Edit（差分が出る）→ 戻す
convert-encoding foo.cmd --to utf8
#（標準 Edit で foo.cmd を編集）
convert-encoding foo.cmd --to cmd
```

> [!WARNING]
> **編集中は `.cmd` が UTF-8 のまま。編集したらすぐ `--to cmd` で戻す**（中断すると UTF-8 で残り、日本語入りは正しく動かない）。読むのは `text read`、消すのは `Remove-Item`（文字コード無関係）。手段の比較は [p260908-01 SJIS のファイルの扱い](notes/10_plan/p260908-01-sjis-file-handling.md)。

### SJIS のファイルを読む

<strong>読み取りツールは SJIS を UTF-8 として読むため化ける。</strong>文字コードを指定する手段が無いので、`--read` を通す。

```powershell
convert-encoding tools/80_ops/foo.cmd --read
```

> [!WARNING]
> <strong>スクリプトから使うときは受け取る側を UTF-8 に固定する。</strong>Windows PowerShell 5.1 は外部コマンドの出力を OEM コードページ（932）として読むため化ける。`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` を先に置く。pwsh 7 は既定で UTF-8。

### バイト列を 16 進で見る

**判定できないファイルや、化けて見えるファイルの中身をバイト単位で確かめる。**`--offset` と `--bytes` で範囲を絞れる。16 バイトごとに改行する。

```powershell
convert-encoding foo.cmd --dump                     # 全体
convert-encoding foo.cmd --dump --offset 0 --bytes 16   # 先頭 16 バイト
```

出力はそのまま `--from hex` に渡せる。書き換えて戻す往復ができる。

> [!IMPORTANT]
> **改行を書かなければ、改行は変えない。**「指定しなかったものは変えない」で通している。用途名だけは例外で、種類ごとに改行まで決まる。

### 変換元は自動で判定する

BOM を見たあと、UTF-8 と SJIS の両方で検査して決める。両方で成立するときは、読んだ文字が「よく使う文字」（かな・JIS 第一水準の漢字など）かの割合で見分ける。<strong>それでも判定できなければ何も書き込まずに終える。</strong>推測で変換すると元へ戻せないため。`--from` で明示すると判定を飛ばす。

> [!NOTE]
> <strong>半角カタカナだけの短いファイルは、UTF-8 とも SJIS とも読めて止まることがある。</strong>そのときは `--from sjis` のように明示する。ふつうの日本語文なら数十文字あれば一意に決まる。

### 失われる文字があれば止まる

SJIS に無い文字（絵文字・ハングル・簡体字など）は `?` に置き換わって元に戻せない。<strong>変換の前に検査し、見つかれば書き換えずに終了コード 4 で終える。</strong>その文字と行番号を出すので、どこを直せばよいか分かる。承知のうえで進めるときは `--force` を付ける。

**元のバイト列が指定した組として読めないときも、同じ終了コード 4 で止まる**（原因は逆で、変換元のバイトが読めない側）。同一組へのバイト保持は対象外。`--from` で組を明示すれば読み方を変えられる。

> [!NOTE]
> <strong>変換後のバイト列が元と同じなら、ファイルに触らない。</strong>更新日時が変わらないので、何度実行しても同じ結果になる。

詳細は[仕様書](notes/10_plan/p260906-01-convert-encoding.md)にある。

## 5. 文字コードを問わず読む・探す・書く（text）

`text` は 1 本の多機能コマンドで、**SJIS（cmd・bat）・UTF-16（reg）・UTF-8BOM（html）でも壊さず**読み・検索・編集・書き込みができる。標準の Read・Grep・Edit・Write がこれらで化ける・漏らす・破壊するのを避けるためのもの。**文字コードと改行の「組」はツールが判定する**ので、渡す前に知っている必要はない。**変換先で表現できない文字は、黙って `?` にせず書かずに止まる**（下記）。

> [!IMPORTANT]
> <strong>`text` の主役は `read`（読む）と `find`（探す）。</strong>cmd・bat の作成・修正は convert-encoding ＋標準ツールで足りる（差分も見える／前章）。`edit` / `write` は**数百行以上の非 UTF-8 や reg など**の補足。

| サブコマンド | 代わり | 何をするか |
|---|---|---|
| `text read` | Read | 何であろうと読み、UTF-8 で見せる |
| `text find` | Grep | 何であろうと探す（SJIS の日本語も当たる） |
| `text edit` | Edit | 部分置換して**元の組のまま書き戻す** |
| `text write` | Write | 指定・または既存の組で全文を書く |
| `text replace` | sed -i | 複数のファイルにまたがって、一致を全部置き換える。**ファイルごとに元の組のまま書き戻す** |

**サブコマンドごとの書式とオプションは `text <read|find|edit|write|replace> --help`**（`-h` も）で出る。**サブコマンドの直後に置いたときだけ**効く。後ろに置いた `--help` は、`--new "--help"` のような値と区別できないため。

<strong>出力は UTF-8。スクリプトから使うときは、受け取る側も UTF-8 に固定する。</strong>Windows PowerShell 5.1 は外部コマンドの出力を OEM コードページ (932) として読むため化ける。`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` を先に置くか、`psh` を通す。pwsh 7 と Bash は、そのままで読める。

### 読む・探す

```powershell
text read tools/80_ops/foo.cmd            # SJIS でも化けずに読む（◆ ヘッダーに組・digest）
text read tools/80_ops/foo.cmd --lines 3-5  # 範囲を絞る（省トークン）
text read tools/80_ops/foo.cmd --lines 3-10000  # 3 行目から最後まで
text find 日本語 --path . --recurse --include "*.cmd,*.reg"
```

`read` の `--lines` は、<strong>終わりが全行数を超えたら最後の行で打ち切る。</strong>実際に出した範囲はヘッダーの `lines=` と行番号で分かる。開始が全行数を超えたときはエラー（終了コード 2）。**`edit` の `--lines` は打ち切らず、はみ出せばエラーにする**（書き換える範囲を取り違えないため）。

**`edit` と `write --keep` は、バイナリ（UTF-16 でないのに NUL を含むファイル）を書き換えず、終了コード 2 で止まる。**`find` が飛ばすのと同じ判定で、`--from` で組を明示しても効く。`write --to` は全文を指示どおり書くので対象外。

`find` は**ファイルごとに ◆ 見出し＋一致行**を出す（サクラエディタの grep 風）。**複数の glob はダブルクォートで囲む**（`"*.cmd,*.reg"`）。フォルダを外すのは `--exclude-dir`。

#### 既定で外すフォルダ

`find` は **`tmp` ・ `etc` ・ `node_modules` ・ `.git` を見ない**（`check-markdown` と同じ）。`--exclude-dir` は**この既定に足す**形で、渡しても既定は消えない。

> [!CAUTION]
> <strong>`etc/history/jsonl` には会話ログが入る。</strong>素で `--recurse` を撃つとここまで読み、<strong>過去の会話が出力に出る。</strong>共通ルール「.gitignore で除外されたファイルの取り扱い」を破ることになるため、既定で外してある。

**git の管理下では、`.gitignore` で外したもの (Rust の `target` 等) も既定で読まない** (find ・ replace とも。238-A)。外したフォルダの中には入らないので、大きい置き場でも遅くならない。外した件数は標準エラーに 1 行出す。`--path` そのものが外されている (名指しした) ときは、今までどおり読む。

意図して見たいときは `--no-default-exclude` で解除する。**付け忘れると読んでしまう形ではなく、明示したときだけ読む形にしてある。**

`--regex` を付けると、検索語を正規表現 (JavaScript の書き方) として読み、**行ごとに**当てる。付けなければ、`.` や `[` も文字のまま探す。`-i` と合わせられる。読めない正規表現は終了コード 2。

### まとめて置き換える (replace)

```powershell
text replace "[[旧名" "[[新名" --path . -r --include "*.md" --dry-run   # 件数と、変わる行の前 (-) と後 (+) を見る
text replace "[[旧名" "[[新名" --path . -r --include "*.md" --expect 59  # 見た件数と同じときだけ書く
text replace "v(\d)\.(\d)" "v$1-$2" --path . -r --regex                 # 正規表現。置き換える側で $1 等を使う
```

- **ファイルの選び方は `find` と同じ** (`-r` ・ `--include` ・ `--exclude` ・ `--exclude-dir` ・ 既定で外すフォルダ)。1 ファイルの中の一致は、全部置き換える
- **文字コード ・ BOM ・ 改行は、ファイルごとに元のまま**書き戻す (SJIS ・ UTF-16 も)。一致しなかった部分のバイト列は変えない
- 出力は、ファイルごとの件数と合計。`--dry-run` は書き換えず、変わる行の前と後も出す
- `--regex` のとき、置き換える側で `$1` ・ `$&` ・ `$<名前>` ・ `$$` を使える。付けなければ `$` もそのまま書く。`^` と `$` は、`find` と同じく行の頭と終わりに当たる。置き換える側に書いた `\n` は、改行ではなく文字のまま入る
- <strong>全部のファイルを組み立ててから書く。</strong>次のときは、どのファイルも書き換えない。一致が 0 件 (終了コード 1。`--expect 0` を渡したときは 0 で終わる)、置き換えた文字がそのファイルの組で表せない (終了コード 5)、合計が `--expect` と違う (終了コード 6)
- **`--rename` を渡すと、ファイルの名前も置き換える** (239-A)。フォルダ名は変えない。名前の一致も合計と `--expect` に数え、`--dry-run` では古い名前と新しい名前を並べて出す。新しい名前のファイルが既にある ・ 2 つのファイルが同じ名前になる ・ 名前に使えない文字が入る、のどれかなら、中身も名前も書き換えない (終了コード 7)。中身を書き終えてから名前を変え、git の管理下のファイルは `git mv` で変える

> [!TIP]
> <strong>`--dry-run` で見た件数を、本番の `--expect` に渡す。</strong>見てから流すまでのあいだに、ほかのセッションがファイルを変えていれば、件数が合わずに止まる。

### 編集する

```powershell
text edit foo.cmd --old "powershell.exe" --new "powershell"     # 中身で指す
text edit foo.cmd --lines 3-3 --digest 9f2a1c33 --new "..."     # 行範囲＋合言葉
```

`--digest` は `read` が返す合言葉（行範囲＋サイズ＋更新日時）。**read してから edit する間に別の人が更新していれば、合言葉が合わずに止まる**（競合検知）。`old_string` を書かずに済むぶんトークンも軽い。ファイルから中身を渡すときは `--old-file` / `--new-file`。

### 書く

```powershell
text write new.cmd --to cmd --in tmp/body.txt   # 用途名で組を決めて書く
text write app.reg --keep --in tmp/body.txt     # 既存の組を保って書く
echo @echo off | text write new.cmd --to cmd    # 標準入力／第 2 引数でも渡せる
```

`--to` ・ `--from` に書ける名前は convert-encoding と同じ (232-B)。用途名 (`ps1` `cmd` `bat` `reg` `html`)、文字コード (`utf8` `utf8bom` `sjis` `utf16le` `utf16be`)、改行を足す `/lf` `/crlf` (`utf8/crlf`)。**文字コードだけを渡すと、改行は変えない**: 既存のファイルがあればその改行、無ければ中身のまま。`--from` は用途名も受ける (`--from cmd` は sjis)。

> [!WARNING]
> **変換先で表現できない文字は、書かずに `exit 5` で止まる**（cmd＝SJIS に無い絵文字・ハングル・`✓` など）。黙って `?` にはしない。`edit` も同じ。中身は `--in <path>` か第 2 引数で渡す（空の標準入力では上書きしない）。

> [!IMPORTANT]
> **UTF-8 と分かっているファイルは標準の Edit のほうが快適**（差分プレビュー・自動追跡）。`text` の出番は **SJIS・UTF-16・UTF-8BOM** のときと、大きな範囲を安く置換したいとき。`--from <組>` で判定を上書きできる（`convert-encoding --from` と同じ「入力側」の指定）。

詳しい仕様は [p260907-01 text ツール](notes/10_plan/p260907-01-text-tools.md) にある。

## 6. PowerShell を呼ぶ（psh）

<strong>Bash から PowerShell を呼ぶと、日本語の出力が化ける。</strong>PowerShell が呼んだ .NET 製の exe が CP932 で出すため。`psh` は間に入って、受け取ったバイト列を読み分けて **UTF-8 で流し直す。**

```shell
psh tools/40_test/run-tests.ps1          # ps1 を実行する（引数はそのまま後ろに足す）
psh -c "Get-ChildItem . | Measure-Object"  # 式を実行する
psh --pwsh -c "$PSVersionTable.PSVersion"  # pwsh（7）で走らせる
```

| オプション | 意味 |
|---|---|
| `-c <式>` ・ `--command <式>` | 式を実行する。**式は 1 つの引数として渡す** |
| `--pwsh` | pwsh（7）で走らせる。**先頭に置く** |
| `--help` ・ `-h` | 使い方を出して終わる。**先頭に置いたときだけ**（`psh foo.ps1 --help` の `--help` は `foo.ps1` へ渡る） |

オプションを付けなければ第 1 引数を ps1 のパスとして実行する。引数は `-File` と同じ規則で渡る（`-` で始まる語は引数の名前、それ以外は値。値の `$` や `;` は展開されない）。<strong>いずれも `-NoProfile -ExecutionPolicy Bypass` が付く。</strong>終了コードは PowerShell のものをそのまま返す。

<strong>5.1（既定）を呼ぶときは、環境変数 `PSModulePath` を子に渡さない。</strong>pwsh（7）の窓から呼ぶと 7 の置き場が混ざった値を 5.1 が受け継ぎ、`Get-FileHash` などが見つからなくなることがあるため。変数が無ければ 5.1 は Machine と User の値から自分で組み立てる。`--pwsh` のときは外さない。**呼び出し元で `PSModulePath` に足した置き場は、psh 経由の 5.1 には届かない**。足した置き場を使いたいときは、ps1 の中で足すか、`--pwsh` を付ける。

### PowerShell は UTF-8（65001）で動く

<strong>ps1 の中で外部コマンドの出力を変数に取り込むと、PowerShell は自分のコンソールのコードページで文字列にする。</strong>932 ならこのリポジトリのツールが出す UTF-8 が化け、65001 なら SJIS が化ける。取り込んだあとに化けたものは、psh の読み分けでは直せない。

`psh` は PowerShell を自分専用のコンソールで起動し、<strong>そのコンソールを 65001 にする。</strong>UTF-8 のツールの出力は正しく取り込める。<strong>SJIS を出すもの（SJIS の cmd 等）を取り込むと化ける。</strong>呼び出し元の窓のコードページには触らない。

> [!IMPORTANT]
> <strong>exit を書かない ps1 は、最後の外部コマンドの終了コードが返る。</strong>UTF-8 にする 1 行を先に実行するため、ps1 は `-File` ではなく `-Command` の中から呼んでいる。`-File` なら 0 になる場面で、psh は外部コマンドの値（例: 5）を返す。確実に 0 で終えたい ps1 は、最後に `exit 0` を書く。

### 窓で使うときは、直に呼んだのと同じ

**出力先が窓（端末）なら、psh は PowerShell を同じ窓で `-File` のまま起動し、入出力をすべて任せる。**`powershell -File` を直に呼んだのと同じ動きで、キーボードの入力も Ctrl+C も効く。窓のコードページは変えない（上の「UTF-8（65001）で動く」は、出力先がパイプやファイルのときの話）。

### 標準入力は ps1 に渡る

**標準入力がパイプやファイルなら、PowerShell に引き継がれる。**`echo hello| psh foo.ps1` の `hello` は、ps1 の `[Console]::In.ReadToEnd()` で読める。標準入力の JSON を読む ps1（Claude Code のフック等）も、psh 経由で試せる。Claude Code の Bash ツールから呼んだときの標準入力は空（読めばすぐ終わる）なので、入力待ちで止まらない。

出力先がパイプやファイルで、標準入力だけが窓のとき（`psh foo.ps1 > out.txt` を窓で打つ等）は、標準入力を渡さない。PowerShell は別のコンソールで動くため、窓のキー入力を渡すと Ctrl+C も届かず窓ごと止まる。

### 実体は Rust の exe（無ければ TypeScript）

`bin/psh.cmd` ・ `bin/psh` は、`src/psh-rs/target/release/psh.exe`（Rust 版）があればそれを使い、無ければ `src/psh/psh-main.ts` を bun（無ければ node）で走らせる。exe は `tools/20_build/build-psh-rs.cmd` で作る（git には含めない）。動きは両方で同じで、同じテストを当てている。

Rust 版は処理系を挟まないぶん軽い。PowerShell を除いた psh 自身の物理メモリは約 4 MB（bun 26 MB ・ node 52 MB）、起動も速い（`-c "1"` で平均 402 ms。bun 567 ms ・ node 652 ms ・ powershell を直に呼んで 357 ms）。測った手順と結果は[計画書](notes/10_plan/p260929-01-psh-rust.md)にある。

### 既定は 5.1。7 ではない

ps1 は Windows PowerShell 5.1 で動くように書く決めがある。<strong>厳しい側で動かさないと、7 でしか通らない書き方に気づけない。</strong>起動も 5.1 のほうが速い（実測 185ms 対 285ms。7 は .NET Core の起動コストが乗る）。

### クォートの注意

`powershell -Command "…"` に文字列を渡すと<strong>引用符が二重に解釈される。</strong>エラーにならず、静かに違う内容で動くことがある。`psh` は子プロセスを配列のまま起動するので、この段が 1 つ減る。

> [!WARNING]
> <strong>式の中の `$` は呼び出し側のシェルが先に食う。</strong>Bash から渡すならシングルクォートで囲む（`psh -c '$PSVersionTable'`）。**PowerShell に渡したい変数を、呼び出し側で展開させない。**

## 7. ページングして読む（less）

<strong>DOS の `more` へ UTF-8 の出力をパイプすると文字化けする。</strong>PowerShell・.NET 系の出力コードページ問題の受け手側（「PowerShell を呼ぶ（psh）」と根が同じ）。`less` は UTF-8 のまま画面に収まる分だけ表示する。

```shell
type README.md | more   # 文字化けする（DOS の既定のコードページで読むため）
type README.md | less   # UTF-8 のまま化けずに読める
```

| キー | 動き |
|---|---|
| `q` | 終了 |
| `PageDown` ・ `Space` | 画面の高さの 3/4 くらい下 |
| `↓` ・ `Enter` | 1 行下 |
| `↑` | 1 行上 |
| `PageUp` | 画面の高さの 3/4 くらい上 |

出力先が端末でない（ファイルへのリダイレクト等）ときは、ページングせずそのまま流す。<strong>パイプ専用で、ファイル引数は受けない。</strong>検索・行番号表示は今回持たない。

**入力の文字コードは自動判定する**（UTF-8・SJIS・UTF-16 等。`convert-encoding`・`text` と同じ判定ロジック）。決められないときは UTF-8 として読む。

<strong>端末の桁数を超える行は、折り返して表示する。</strong>スクロールとステータス行の ％ は、折り返したあとの画面の行で数える。右端に 1 桁しか残っていない所へ全角文字が来るときは、空白を入れて折り返す。端末の大きさを変えても、折り返しは起動したときの桁数のまま。

<strong>出力は、端末表示・素通し（ファイル・後続コマンドへのパイプ）のどちらも常に UTF-8 になる。</strong>入力側でどの文字コードと判定されても、内部で一度デコードしてから書き出すため、素通し時も入力の文字コードのまま流れることはない。

## 8. プロセス一覧を見る（psls）

**プロセスを親子関係のツリーで一覧する。**`bun:ffi` で Windows API を直接呼ぶため **Bun 専用**（`node` では「bun が必要です」で終わる）。

```shell
psls               # 全プロセスをツリーで見る
psls claude.exe    # "claude.exe" を含む行だけに絞り込む（大小文字は区別しない）
psls --json bash   # 機械が読める JSON の配列で出す（フックやスクリプトから使う）
```

| 形式 | 意味 |
|---|---|
| `<pid> <開始時刻> (<経過時間>) <物理メモリ> <exe> <罫線><コマンド行>` | 1行1プロセス。既定は親子関係のツリー表示 |
| キーワード（省略可） | 含む行だけに絞り込む（大小文字は区別しない）。一致行は太字＋緑でハイライトし、ツリーの形を保つため祖先も残す |
| `-f`, `--full-path` | exe 欄をフルパスで表示する（既定はファイル名のみ。同名別パスは `*1`・`*2` で区別し、末尾に対応表を出す） |
| `--no-trim` | コマンド行を端末幅で切り詰めない |
| `--json` | JSON の配列で出す（色 ・ 罫線 ・ 対応表は出さない。キーワードの絞り込みは同じく効く）。形は下の表のとおり |

<strong>`--json` は、フラットな配列を、ツリー表示と同じ順（親が子より前）に 1 要素 1 行で並べる。</strong>親子は `ppid` から組み立てる。`-f` ・ `--no-trim` は効かない（`exe` は常にフルパス、`cmdline` は切り詰めない）。

| キー | 型 | 意味 |
|---|---|---|
| `pid` ・ `ppid` | 数 | プロセス ID と、親のプロセス ID |
| `name` | 文字列 | 実行ファイル名（パス無し） |
| `exe` | 文字列 | フルパス（取れなければ `name` と同じ） |
| `creation` | 文字列 または `null` | 起動時刻。JST の ISO 8601（`2026-11-15T00:04:46+09:00`） |
| `cmdline` | 文字列 または `null` | コマンド行の全体（埋め込みの改行は空白に置き換え済み） |
| `memBytes` | 数 または `null` | 物理メモリ使用量（ワーキングセット、バイト） |

取得できない項目（権限不足等）は、`--json` では `null`、表示では `-`（コマンド行は `(-)`）にする。**管理者として実行すると `SeDebugPrivilege` を自動で有効化し、より多くのプロセスの情報を取得できる**（一般ユーザーでは無効化されずそのまま動く）。

## 9. HTTP で受けたコマンドを新しい窓で起動する（spawn-server）

<strong>HTTP で受けたコマンドを、サーバーと同じユーザー ・ 同じ環境変数のまま、新しい窓で起動する。</strong>サーバーは起動するだけで、終わりを待たず出力も受け取らない。サーバーだけを止めても起動したものは残る（`taskkill /T` で止めると一緒に止まる）。node で動かすときは koffi があれば速く起動し、無ければ PowerShell 経由になって 0.6 秒ほどかかる。

```shell
spawn-server --port 8790
```

<strong>ブラウザで `http://127.0.0.1:8790/`（`http://localhost:8790/` でもよい）を開くと入力ページが出る。</strong>コマンドを入れて Enter で起動し、pid が下に積まれる。スクリプトからは `POST /run` を呼ぶ。

```powershell
$body = @{ command = 'claude -c'; cwd = 'W:/2026/20260930-sample'; title = 'sample' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/run -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

| 項目 | 意味 |
|---|---|
| `command` | 必須。新しい窓の `cmd /c` に渡す。窓はコマンドが終われば閉じる |
| `cwd` | 省略可。起動するカレントフォルダ（省略時はサーバーのカレントフォルダ。入力ページでは既定値とプレースホルダに出る） |
| `title` | 省略可。窓のタイトル（省略時はコマンド文字列） |
| 応答 | `200 {"pid": …}`（窓の中の `cmd` の pid。`taskkill /PID … /T` で中身ごと止まる）・ `400` 形が違う ・ `403` Host が `127.0.0.1:<port>` ・ `localhost:<port>` でない、またはほかのページからの依頼 ・ `500` 起動できない |

> [!CAUTION]
> <strong>任意のコマンドを本人の権限で走らせる口になる。</strong>待ち受けは `127.0.0.1` だけで、ブラウザからの依頼は自分の入力ページからのものだけを通し、`Host` も `127.0.0.1:<port>` ・ `localhost:<port>` に限る（よそのドメインを 127.0.0.1 に向ける手口を防ぐ）が、<strong>トークンは無いので、同じ PC のほかのプロセスからの依頼は防げない。</strong>使わないときは止める。

## 10. クラウドのセッションを準備する（cloud-session-start）

<strong>クラウドのセッション（Linux）で、共通ルールと共有ツールを使える状態にする。</strong>クラウドの環境は毎回作り直されるため、`AGENTS.md` が参照する `../ai-agent-rules/` も、このプロジェクトの道具も無い。セッションの開始時に、プロジェクト側の入り口から呼ぶ。手順は共通ルール「クラウド作業のルール」に従う。

```shell
cloud-session-start --project "$CLAUDE_PROJECT_DIR" --env-file "$CLAUDE_ENV_FILE"
```

| 順 | すること |
|---|---|
| 1 | `ai-agent-rules` ・ `ai-agent-tools` を、プロジェクトの隣に `--depth 1` で clone する。目印のファイル（`common-rules.md` ・ `bin/html2md`）があれば clone しない |
| 2 | 既にあれば、**日（JST）が変わっていたときだけ** fetch して rebase する。最後に取得・更新した日は各リポジトリの `.git/last-update-date` に残す |
| 3 | `bin/` のうち拡張子の無いもの（sh 版）に実行権限を付け、`--env-file` に PATH を通す行を書く |
| 4 | プロジェクトの git の author を、`ai-agent-rules` の最新コミットと同じにする（`.git/config` にだけ書く） |

| オプション | 意味 |
|---|---|
| `--project <パス>` | 対象のプロジェクトフォルダ（既定: カレントフォルダ）。隣に置く場所と、author を書くリポジトリが決まる |
| `--env-file <パス>` | PATH を通す行の書き込み先。Claude Code では `CLAUDE_ENV_FILE` を渡す。無ければ PATH は通さず、そう報告する |
| 終了コード | 常に `0`（失敗は出力で伝え、セッションは止めない）。引数の誤りだけ `2` |

<strong>出力は、セッションの文脈に入る報告文。</strong>clone ・ 更新 ・ 失敗をそのまま書くので、エージェントはそれを読んでユーザーに伝える。author の値は出さない。

> [!IMPORTANT]
> <strong>未 commit の変更がある置き場は更新しない。</strong>fetch ・ rebase に失敗したときは rebase を中止して元に戻し、古いまま使う。どちらも出力で報告する。置き場に目印のファイルが無いものがあれば、消さずに報告する。

> [!NOTE]
> <strong>自分自身を rebase で書き換えるため、本体は関数にまとめて読み終えてから走らせている。</strong>bash はスクリプトを少しずつ読むので、走っている途中でファイルが変わると、途中から別の内容を読む。

## 11. 音声を書き起こす（transcribe）

```powershell
transcribe a.wav b.wav                      # a.txt ・ a.json ・ b.txt ・ b.json を音声と同じフォルダに出す
transcribe voice/*.wav --out tmp/asr        # 出し先を指定する
transcribe talk.wav --lang en               # 言語を指定する（既定は ja、auto で自動判定）
transcribe talk.wav --model <モデルのパス>  # 別のモデルを使う
transcribe talk.wav --verbose                # whisper-cli の出力（進捗 ・ 途中経過）も出す
transcribe --dir voice --ext "wav,mp3"      # フォルダ直下の wav ・ mp3 をすべて渡す
transcribe --list voice/list.txt            # 一覧ファイルに書いた音声を渡す
```

<strong>中身は whisper.cpp の `whisper-cli`。</strong>渡した音声を**すべて 1 回の起動でまとめて**書き起こす。モデルの読み込みは 1 回で済むので、細かいファイルが多いときほど、1 本ずつ呼ぶより速い。

- <strong>音声は変換せずに渡してよい。</strong>whisper-cli が自分で 16kHz ・ モノラルに直す（24kHz ・ ステレオの WAV で確かめた。mp3 等は未確認）
- 出力名は、音声の名前から拡張子を除いたもの。`.txt` は書き起こしの文、`.json` は区間ごとの時刻付き
- **出力名がぶつかるとき（`--out` に同じ名前の音声を 2 つ渡す等）は、上書きせずに止まる**
- 標準出力には、出したファイルの一覧だけを出す。<strong>whisper-cli の出力は、失敗したときだけ標準エラーに出す。</strong>進捗や書き起こしの途中経過を見るなら `--verbose`
- **Bash から直接呼んでよい**。UTF-8 で出すため化けない。`psh` で包まない
- 終了コード: 0 成功 ／ 1 書き起こしの失敗 ／ 2 引数の誤り、whisper-cli ・ モデル ・ 音声が無い

> [!WARNING]
> <strong>無音や雑音から文を作ることがある。</strong>無音の WAV を渡すと「ご視聴ありがとうございました」と書き起こした。whisper によく知られた現象。書き起こしが空でないことを、音声が入っている証拠にしない。

### 多くの音声を渡す（--list ・ --dir）

<strong>cmd から呼ぶと、1 行の長さに上限がある。</strong>100 本を超える音声のパスを並べると `The command line is too long.` で落ちる。そのときは引数に並べずに、次のどちらかで渡す。convert-audio も同じ。

- `--list <一覧ファイル>`: 1 行に 1 つのパス（UTF-8）。空行と `#` で始まる行は読み飛ばす。**相対パスは、一覧ファイルのあるフォルダから見る**
- `--dir <フォルダ> --ext <拡張子>`: フォルダ直下の、拡張子が合うファイルを名前順に渡す。`--ext` は必須で、カンマ区切りで複数渡せる（大小と先頭の `.` は問わない）。**下の階層は見ない**
- 音声の引数 ・ `--list` ・ `--dir` は一緒に使え、どれも何回でも渡せる。同じファイルが重なったら 1 回だけ処理する
- 一覧ファイル ・ フォルダが無いとき、`--dir` で 1 本も見つからないときは、終了コード 2

### whisper-cli とモデルが無いとき

<strong>whisper-cli とモデルは Git に入っていない。</strong>無い PC では、置き場を示して終了コード 2 で止まる。入手は ai-agent-tools 側で行うので、ai-chat-lite で依頼する。

## 12. 音声の形式を変える（convert-audio）

```powershell
convert-audio voice/*.wav --to mp3                   # 64kbps の mp3 を音声と同じフォルダに出す
convert-audio voice/*.wav --to mp3 --out dist/voice  # 出し先を指定する
convert-audio talk.wav --to mp3 --bitrate 128        # ビットレートを指定する（kbps）
convert-audio talk.wav --to wav --rate 16000 --mono --out tmp  # 16kHz ・ モノラルの WAV にする
convert-audio talk.wav --to mp3 --force              # 既にある出力を上書きする
convert-audio talk.wav --to mp3 --verbose            # ffmpeg の出力を 1 件ずつ出す
convert-audio --dir voice --ext wav --to mp3         # フォルダ直下の wav をすべて変える
convert-audio --list voice/list.txt --to mp3         # 一覧ファイルに書いた音声を変える
```

<strong>中身は ffmpeg。</strong>出力名は、音声の名前の拡張子だけを変えたもの。

| `--to` | 中身 | `--bitrate` |
|---|---|---|
| `mp3` | MP3 | 受ける（既定 64） |
| `ogg` | Ogg Vorbis | 受ける（既定 64） |
| `m4a` | AAC | 受ける（既定 64） |
| `flac` | FLAC（可逆） | 受けない（渡すと誤り） |
| `wav` | 16bit PCM（無圧縮） | 受けない（渡すと誤り） |

- `--rate`（周波数）・ `--mono` を省くと、元のまま
- <strong>多くの音声は `--list` ・ `--dir` で渡す。</strong>決まりは transcribe の[「多くの音声を渡す」](#11-音声を書き起こすtranscribe)と同じ
- <strong>出力が既にあると、何も変換せずに止まる。</strong>上書きするなら `--force`。入力と出力が同じファイルになる指定（同じフォルダで wav から wav 等）は、`--force` でも誤り
- 標準出力には、出したファイルの一覧だけを出す。**ffmpeg の出力は、失敗したときだけ標準エラーに出す**（どの音声で失敗したかも出す）。1 件ずつ見るなら `--verbose`
- **Bash から直接呼んでよい**。UTF-8 で出すため化けない。`psh` で包まない
- 終了コード: 0 成功 ／ 1 変換の失敗 ／ 2 引数の誤り、ffmpeg ・ 音声が無い、出力が既にある

<strong>ffmpeg は Git に入っていない。</strong>無い PC では、置き場を示して終了コード 2 で止まる。入手は ai-agent-tools 側で行うので、ai-chat-lite で依頼する。

## 13. 会話ログから公開用のページを作る（history2html）

```powershell
history2html                           # カレントのプロジェクトの etc/history/jsonl を読み、notes/91_history に書く
history2html --out tmp/history         # 出し先を変える（公開する前に試すとき）
history2html --in ../logs/jsonl        # 会話ログのフォルダを変える
history2html --title "紙芝居" --lead "紙芝居アニメを作る"  # 題と 1 行の概要を変える
```

<strong>自分のプロジェクトの会話ログを読み、自分のプロジェクトの中に書く。</strong>伏せ字を掛けた静的なページで、外部のサイト（GitHub Pages 等）にそのまま置ける。

- <strong>伏せる語のリストが要る。</strong>check-public と同じ、プロジェクト直下の `_public-ng-words.txt`（`--word-list` で差し替えられる）。人の名前 ・ 社名など、式では見つけられない語を 1 行に 1 つ書く。**無ければ止まる**（空のファイルでよい）
- 伏せるもの: ユーザープロファイルのパス（自分のものは `~`）・ git の author ・ マシン名 ・ メールアドレス ・ 伏せる語 ・ セッションの URL ・ 鍵と `password=` 等の値 ・ 内部のホスト名とプライベートの IP
- <strong>書き出す前に、出力の全体をもう一度検査する。</strong>1 件でも残れば何も書かずに終了コード 1。どのファイルに何の種類が残ったかだけを出す
- 画面に、伏せた後の語を件数とともに並べる（`✅ 〈個人名〉  3 件`）。元の値は出さない。**伏せる語のリストが空のとき、git の author が取れないときは ⚠️ を出す**（書き出しは止めない）
- 題はプロジェクトのフォルダ名（`--title`）と 1 行の概要（`--lead`）。概要を省くと、README.html のタイトルバーの概要（`.lead`）を使う
- 載せるのは、人の発言 ・ AI の本文 ・ ツールの名前と 1 行の要約（コマンドの 1 行目 ・ パス ・ 検索語）。**ツールの結果 ・ 思考 ・ system-reminder ・ 通知の中身 ・ サブエージェントは載せない**
- 出し先が空でなく、前回 history2html が作った印（`data/index.js`）も無ければ書かない。印があれば `data/` を作り直す。**中身が同じファイルは書かない**ので、続けて実行しても、変わるのは新しい日 ・ 最終日 ・ 目次だけ
- 画面には件数だけを出す。会話の本文も、伏せた値も出さない。**Bash から直接呼んでよい**（`psh` で包まない）
- 終了コード: 0 成功 ／ 1 伏せ漏れがあり、書き出さなかった ／ 2 引数の誤り、会話ログ ・ 伏せる語のリストが無い、出し先が別のもの

### ページの見方

- `index.html` を `file://` のまま開ける（サーバは要らない）。開くといちばん古い履歴（いちばん上）を出す
- <strong>既定では人の発言だけを出す。</strong>応答の位置の記号（上下の外側へ向いた矢印）をクリックすると、その応答を展開する。開いた応答の上下の記号（内側へ向いた矢印）で畳む。ヘッダーの「すべて展開」で全部を出す
- 左の目盛り: 月 ・ 日 ・ 人の発言の線。クリックでそこへ飛ぶ。つまみを上下にドラッグすると右が動く。線に 0.5 秒置くと日時を出し、出たあとは上下に動かすだけで追従する
- 同時に動かしたセッションは、人の発言の時刻順に混ぜて並べる。吹き出しの端の色でセッションを見分ける
- **検索**: 3 文字以上は入力のたびに、1〜2 文字は Enter を押したときに、人の発言と応答の両方を探し、当たったところへ飛ぶ（応答なら展開する）。`⇈ ↑ ↓ ⇊` で一番上 ・ 上 ・ 下 ・ 一番下の当たりへ。`3/27` のように件数を出す。Enter で次、Shift+Enter で前。検索欄にカーソルを置くと、裏で全部の日を読み始める
- ヘッダーの「先頭へ」「最新へ」で、いちばん古い会話 ・ いちばん新しい会話へ飛ぶ
- 「応答を閉じる ／ すべて展開」はタブを閉じるまで覚える（sessionStorage の `history2html.mode`）
- Markdown（表を含む）は CDN の marked で描く。読めないときは本文を文字のまま出す

> [!IMPORTANT]
> <strong>機械の伏せ字は、公開してよいことの保証にならない。</strong>リストに無い名前、文脈で人が分かる話は残る。公開する前に、人が目で読む。

commit したあとに check-public が書き出したものを `[異体字]` と指摘することがある。会話にキリル文字 ・ ハングルが入っていたときで、秘密ではない。history2html の検査は、この項目を見ない。

## 14. リポジトリを壊さずに GitHub と同期する（safe-push）

```powershell
safe-push "<リポジトリ>" --all                 # 変更をすべて載せて同期する
safe-push "<リポジトリ>" common-rules.md rules  # 名指しのパスだけを載せて同期する
safe-push "<リポジトリ>" --recover             # 途中で止まった取り込みの、戻す対象を表示する (何も変えない)
safe-push "<リポジトリ>" --recover=1a2b3c4d    # 表示に出た合言葉を渡すと、控えてから、取り込む前へ戻す
```

**複数のセッション ・ PC ・ クラウドから書き換えられるリポジトリ**（Obsidian Vault ・ 共通ルール等）を、`commit → pull --rebase → push` の一続きで同期する。Stop フックや cron から呼ぶ前提で作ってある。

- <strong>リポジトリは最初の引数に必ず渡す。</strong>リポジトリの最上位のフォルダを指す。カレントは見ない。**載せ方は `--all` か、パスのどちらか一方**（どちらも無い ・ 両方、は誤り）。`--recover` は、リポジトリだけと一緒に渡す
- **同じ clone に同時に来ても、一続きは重ならない。**`.git/safe-push.lock` でロックを取る。取れなければ 3 秒おきに 4 回（約 9 秒）取り直し、それでも取れなければ飛ばす（終了コード 0。出力に「飛ばしました」と出る）
- 残ったロックは、持ち主（同じホストの pid）が居なければすぐ、居るかどうか分からなければ 5 分を過ぎたら取り除き、出力に報告する。放すのは自分のロックだけ
- <strong>名指しのときは、名指し以外の変更を載せない。</strong>名指し以外の**追跡しているファイルの書きかけ**が残っているときは、**取り込まず**、commit と push だけを試す。別の clone が先に push していれば、push が拒否されて終了コード 4（書きかけが commit されるか無くなってから、取り込まれて送られる）
- commit のメッセージは `safe-push yyyy/mm/dd hh:mm:ss`（JST）で固定
- <strong>push は、やり直さない。</strong>失敗したらエラーで、commit は手元に残り、次の回が送る。浅い clone で取り込みが失敗したときだけ、`fetch --unshallow` のあと 1 回やり直す
- 上流の控え (`refs/remotes/…`) が手元に無いときは、送る件数を数えずに push を試し、出力に「push を試しました」と書く。強制はしないので、上流が先に進んでいれば拒否されて終了コード 4。GitHub 側で消されたブランチへ送ると、ブランチが作り直されることがある
- git は 1 回ごとに 60 秒、一続き全体は 3 分で打ち切る。**reset --hard ・ stash ・ checkout -- は使わない。git の設定は書き換えない**（読むだけ）
- <strong>打ち切ったときは、その回が残した index.lock と rebase の途中の状態を、その場で片付ける。</strong>前の回やほかのプロセスの残り、自分のものと確かめられないものは、消さずに知らせる
- 取り込みの間だけ、印 (`.git/safe-push-pull.json`) と、git の動きの記録 (`.git/safe-push-trace.txt`) を置く。取り込みが途中で止まると残り、次の回が、作業フォルダが半端かを確かめるのに使う
- **始めに rebase の途中の状態が残っていれば、何もせずに止まる**（終了コード 3）。add も commit も取り消しもしない。出力の手順のとおり、人が片付ける
- **前の取り込みが途中で止まり、作業フォルダが半端なら、何もせずに止まる**（終了コード 3。「取り込みの途中で止まったとき」）
- 出力は 1 行 (`--recover` は複数行)。件数とファイル名だけを出し、**ホスト名も中身も出さない**。成功は標準出力、失敗は標準エラー。`--recover` の 1 回目の表示は、コードが 3 でも標準出力
- **Bash から直接呼んでよい**。UTF-8 で出すため化けない。`psh` で包まない

### 終了コード

| コード | 意味 |
|---:|---|
| 0 | 同期した、載せるものも取り込むものも無かった、またはロックが取れず飛ばした（出力で区別する） |
| 1 | そのほかの失敗（commit の失敗 ・ git が時間切れ ・ 取り込みの失敗 ・ 一続き全体の上限 ・ 送るものを数えられない） |
| 3 | 人の対応が要る。取り込みでぶつかった（ぶつかったファイル名を出す） ・ rebase や取り込みの途中の状態が残っている |
| 4 | push に失敗した（認証 ・ 回線 ・ 拒否） |
| 5 | 引数や置き場の誤り（clone の最上位でない ・ 上流が無い ・ detached ・ パスが外 ・ 存在しない） |

`--recover` のときは、次の意味になる (4 は出ない)。**書き換えを始める前に止まったときは、対象のファイルもロックも変わっていない。**

| コード | `--recover` のときの意味 |
|---:|---|
| 0 | 戻し終えた、または戻すものが無い |
| 1 | もう一度流せば進みうる失敗（別の同期や、残った git が動いている ・ 控えを作れない ・ 控えた後に書き換わった ・ 時間切れ ・ 途中まで戻した）。途中まで戻したときは、そう出る |
| 3 | 人の判断が要る（対象を表示した ・ 合言葉が合わない ・ 止まった回のものと言えないロックがある ・ 自動では戻せない名前がある ・ 止まった後にブランチが動いた ・ 印を読めない ・ rebase の途中 ・ 戻した後も半端） |
| 5 | 引数や置き場の誤り（`--all` やパスと一緒 ・ 合言葉の形が違う ・ 上流が無い ・ detached ・ 控えの置き場がリポジトリの中） |

> [!IMPORTANT]
> <strong>終了コードに 2 を使わない。</strong>Stop フックは終了コード 2 を「終わらずに続ける」と読む。ほかのツールは引数の誤りを 2 にしているが、このツールはフックから呼ばれるので変えてある。

### 取り込みの途中で止まったとき

取り込みが途中で止まると、一部のファイルだけが新しくなった、半端な作業フォルダが残ることがある。そのまま送ると、半端な中身や、手元で書いた変更を打ち消す中身が送られるので、**safe-push は、何も送らずに終了コード 3 で止まる**。出力に「取り込みの途中で止まり、作業フォルダが半端です」と出る。

1. **表示する。**`safe-push "<リポジトリ>" --recover`。戻すファイル ・ 除くファイル ・ 消すロックと、自分で書いた分があるかもしれないファイル (★) が出る。何も変わらない
2. <strong>戻す。</strong>表示の最後に出たコマンドを、そのまま流す。対象をリポジトリの外へ控え、中身が同じことを確かめてから戻す。1 件でも控えられなければ、何も変えずに止まる
3. <strong>同期する。</strong>いつもと同じ形で流す
4. <strong>書き足す。</strong>★ のファイルがあれば、控えから、自分が書いた所だけを写す。丸ごと上書きしない

> [!IMPORTANT]
> <strong>AI エージェントは、1 の表示を利用者に見せ、指示を受けてから 2 を流す。</strong>手で消したり戻したりしない。`.git` の中の印 ・ 記録 ・ 一覧 ・ `index.lock` も手で消さない。道具は流した人を見分けられないので、この決まりは使う側が守る。

- フックや自動の同期からは、2 まで進まない。合言葉は、表示した対象から作るので、決まった文字列では通らない
- 控えは `~/.ai-agent-tools/safe-push-recover/` に出来る。自分の書いた中身が入り、自動では消えない。確かめ終わったら消してよい
- 途中で失敗しても、もう一度 1 から流せば続きから戻る。前の回の控えも残り、場所が表示に出る
- <strong>戻す間は、対象のファイルを開いたり書いたりしない。</strong>戻す直前の確かめから git が書くまでの短い間 (遅い PC では数秒) に書かれた分は、控えに入らない
- 止まったころ (前後 5 分) に始まった git が動いていると、ほかのリポジトリのものでも、終わるまで進まない。どのリポジトリの git かを見分けられないため。こちらからは止めない

#### 止まる条件と、止まらないとき

- **止まる条件**: 前の取り込みが無事に終わっておらず、取り込みで変わるはずのファイルに、いま違いがあるとき。強制終了されたときのほか、書き換えるファイルを別のアプリが開いていて、取り込みが失敗したときにも起きる
- **止まらないとき**: 取得 (回線) の失敗、ぶつかって取り消した回、取り込みの間に同じファイルへ書かれて git が始める前に断った回、取り込みと関係ないファイルへの書き込みだけのとき。次の回は、ふつうに同期する
- 止まった後に、取り込みで変わるファイルへ書いた正しい変更があっても、見分けられないので止まる
- 対象の名前は、`.git/safe-push-restore.txt` (取り込む前へ戻すファイル) と `.git/safe-push-remove.txt` (取り込みで出来たファイル) にもある。`--recover` は、これを使わずに、いまの状態から作り直して出す。作業フォルダが元どおりになれば、次の回が印も一覧も消して同期する

### 同期の間に書いた変更が消えることがある

> [!WARNING]
> <strong>取り込みの間に、追跡しているファイルへ書いた変更は、消えることがある。</strong>ぶつかったとき ・ 取り込みが打ち切られたときに、`git rebase --abort` で取り込む前の状態へ戻すため。取り込みは、ふつう数秒、長くて 60 秒。

- **取り出せるもの**: safe-push が commit した分。`git reflog` で「commit: safe-push …」の行を探し、`git show <commit>:<ファイル>` で読む
- **取り出せないもの**: commit していない変更。取り込みが始まった後に書いた分がこれに当たり、reflog にも残らない
- rebase の途中の状態を手で取り消すときも同じ。**先に、書いたファイルをリポジトリの外へ控える**

## 15. 課題を管理する (issue)

<strong>課題を 1 件 1 ファイルの Markdown で持ち、`issue` コマンドで読み書きする。</strong>これまでの `notes/40_issues/issues.html` (1 ファイルに全件) に代わる方式である。`issue` は、作業フォルダから親をたどって `notes/40_issues/items/` を探す。ほかのプロジェクトは読み書きしない。

> [!IMPORTANT]
> <strong>新しい方式への移行は、利用者に依頼されたときに始める。</strong>自分の判断では移さない。移したあとは、旧方式の `issues.html` へ戻さない。

### 使う流れ

<strong>課題を立てる → やることを足す → 見る → 済にする → 片付ける、の順に使う。</strong>各場面で打つコマンドと、起きることは次のとおり (`issue --help` の先頭にも同じ要約がある)。

| 場面 | 打つコマンド | 起きること |
|---|---|---|
| 1. 使い始める | `issue init` | `notes/40_issues/items/` と `project-uuid.txt` を作る。プロジェクトで 1 回だけ。作ったら commit する |
| 2. 課題を立てる | `issue new --title <題> --group <グループ> [--body <本文> \| --body-file <ファイル>] [--from <報告元>] [--refs <番号,…>] [--state 保留] [--id <番号>]` | `--id` は、先に宣言して確保した番号 (`i261103-01` の形) で作るときに付ける。形が違う・手元に既にある・予約済みの番号は、何も作らずに断る。本文が複数行のときは、UTF-8 のファイルに書いて `--body-file` で渡す (PowerShell から `--body` に複数行を渡すと、2 行目以降が消える)。`todo/` にファイルができ、番号 (`i261205-01`) が出る。`--from` を付けると `confirmed: false` も付く (報告元の確認がまだ、の印。場面 8)。`--state 保留` を付けると、`pending/` に立てる (下の「すぐに進めない課題は、保留にする」) |
| 3. やることを足す | `issue todo <id> --add <文>` | `- [未] 文` の行が、最後のやることの次に入る (無ければ末尾に `## やること` を作る)。番号は字下げした行も含め上から通し |
| 4. 今の状態を見る | `issue list` ・ `issue todo <id>` ・ `issue show <id>` ・ `issue view` | `list` は未・着手の一覧、`todo` はやることを番号付きで、`show` は 1 件の中身。`view` は `_issues.html` を作り直して、既定のアプリで開く |
| 5. 課題に着手するとき | `issue set <id> --state 着手` | やることに取りかかる前に打つ。ファイルが `doing/` へ動き、`started` に JST の日時が入る |
| 6. やることが済んだとき | `issue todo <id> --done <n>` | n 番目が `[済]` になる。取りかかったときは `--doing <n>` (`[着手]`)、戻すときは `--undone <n>`。見送るときは `--skip <n> --by <誰> --reason <理由>` (`- [済] [見送り] (誰・日付・理由: …) 元の文` にする。見送りは済として数える) |
| 7. 課題が済んだとき | `issue set <id> --state 済` | ファイルが `done/` へ動き、`closed` に JST の日時が入る。報告元の確認が未 (`confirmed: false`) でも済にでき、`[注意]` が出る |
| 8. 報告元が確かめたとき | `issue confirm <id>` | 報告元があるときだけ。報告元が確かめて OK と返したら打つ。`confirmed` が `true` になる。済にする前でも後でもよい |
| 9. 片付ける | `issue archive <グループ\|番号>` | グループの全件が済で、確認待ち (`confirmed` が false) が無ければ `archived/` へ動かす。確認待ちのまま済にした 1 件があると、グループ全体が止まる。番号なら済の 1 件だけを動かす (確認待ちなら動かせない) |

**済にできない条件** (終了コード 1。何も動かない): **やること (`[未]` ・ `[着手]`) が残っている**。直し方は、やることを `--done` にする。**報告元の確認 (`confirmed`) が `false` でも、済にできる** (決定 322-B)。確認待ちの課題は `issue list --unconfirmed` で探す。

**すぐに進めない課題は、保留にする** (i261225-03)。`issue set <id> --state 保留` で、ファイルが `pending/` へ動く。未 ・ 着手 ・ 済 ・ 保管 (`archived/`) のどれからでもでき、やることが残っていてもよい (済 ・ 保管からなら `closed` は消える)。**`issue list` ・ `issue search` の既定には出なくなる**ので、見るときは `issue list --state 保留` か `--all`。戻すのは `--state 未` か `--state 着手`。保留が残るグループは、`issue archive` で片付けられない。

#### やってはいけない書き方

初心者のエージェントが書いた課題で見つかった乱れ。**検査があるのは、やること行の長さ ・ 状態の語の二重書き ・ `## やること` の有無と位置 ・ `kind` の形 ・ 鍵の順** (すべて警告で、エラーではない。i261212-01)。題の頭の「不具合:」は検査が無く、目安である。

書き方の警告 7 種 (`todo-long` ・ `todo-log` ・ `todo-echo` ・ `todo-double` ・ `todo-skip` ・ `form-todo-missing` ・ `form-order`。`--json` の `findings[].code` はこの名前) は、1 ファイル 1 件で、行番号を並べる。コードフェンスの中の見出しとやること行は数えない。`--todo-max <字数>` (既定 200。1 以上の整数。字数はコードポイント) と `--since <課題番号の頭>` (例 `i261208` ・ `i261208-0a`。この番号以上の課題だけを、この 7 種にかける。既定は全件で、済 ・ archived も含む) を取る。`--since` は前からの検査には効かない。

```
issue check --since i261208 --todo-max 150
```

- **やることを日誌にしない** (`issue check` が警告 `todo-long`。既定 200 字)。やること 1 つは、短い 1 行。調査の経過 ・ 原因 ・ レビューの結果は、本文か別の資料に書く (800 字を超える行があった)。
- **経過の記録を、未 ・ 着手のやることに書かない** (`issue check` が警告 `todo-log`。i261219-02)。字数が `--todo-max` (既定 200) を超え、`yyyy-mm-dd` か `hh:mm` の日時を含む `[未]` ・ `[着手]` の行が当たる (秒付き ・ `v1.2:30` ・ 比の `3:1` ・ 全角の時刻 ・ `12/19` だけの日付は日時に数えない)。経過の記録が未のまま残ると、本題が済んでも課題を済にできない。経過は本文か別の資料に書く。当たった行は `todo-long` には数えない。
- **`issue todo --add` の出力を、次の `--add` の文にしない** (i261219-03)。成功メッセージは `[OK] <id> にやることを足した (n)` だけで、足した文は写さない (`--json` の `changed` には入る)。`--add` の文が `[OK]` ・ `[NG]` (後ろは空白か行末) で始まるときは、足さずに終了コード 5。やることの行の文頭 (状態の語のあと) が `[OK] <id> にやることを足した` の行は、`issue check` が警告 `todo-echo` にする。ループで `--add` を呼ぶときは、出力を変数に受けて次の呼び出しに渡さない。
- **状態の語を二重に書かない** (`issue check` が警告 `todo-double`。文の先頭に、さらに `[未]` ・ `[着手]` ・ `[済]` がある行)。`- [未] [未] 文` にしない。`[未]` ・ `[着手]` ・ `[済]` のどれか 1 つだけ。レビューの指摘の印に `[未]` を使わない。`issue todo --add` は、文頭の `[未]` ・ `[着手]` ・ `[済]` を状態として使う (`--add "[済] 文"` は `- [済] 文`。語が無い文は `- [未] 文`。語だけで文が無いと終了コード 5。最初の 1 語だけを見る。i261219-02)。警告は、どの状態のフォルダでも出る。**済にしようとしたとき ・ `done/` にあるときは**、未のやることが残るとして止まる (済にできず、`issue check` もエラーにする)。`- [済] [未] 文` (印に `[未]` を使い、行頭が `[済]`) は、済の判定では済として数え止まらないので、気づけない。警告で知らせる。書かない。
- **見送りは `- [済] [見送り] (<誰>・yyyy-mm-dd・理由: <理由>) 文` の形で書く** (`issue check` が警告 `todo-skip`。i261219-01・決定 318-A ・ 319-A)。`issue todo <id> --skip <n> --by <誰> --reason <理由>` が、未 ・ 着手の行をこの形にする (日付は今日の JST。`--by` に `・` ・ 括弧 ・ 空白は書けない。済の行と、すでに見送りの行は断る)。状態は 3 段階のままで、見送りは**済の行の文の頭に付く印**。済として数えるので、見送りだけが残る課題は済にできる。`[未] [見送り]` ・ `[着手] [見送り]`、括弧の無い形、理由の無い形、日付が `yyyy-mm-dd` でない形は、警告になる。文の途中の `[見送り]` は、行頭の印ではないので見ない。
- **`kind` は、小文字の英数字と `-` ・ `_` だけ** (`issue check` が警告)。例は `fix` ・ `new`。日本語 (`不具合` 等) にしない。
- **本文に `## やること` を書く** (`issue check` が警告 `form-todo-missing`。`todo/` ・ `doing/` ・ `pending/` の課題だけ。`## やることの整理` のように後ろに字が続く見出しは、`## やること` と数えない)。「場所: ・ 影響: ・ 直し方:」の段落だけにしない。`## やること` は、事後のレビューの見出し (レビューを含み、コード ・ 事後 ・ 再 ・ ソース ・ 実装後 のどれかを含む。事前 ・ 設計 ・ 計画 を含むものは事前) より前に置く (後ろにあれば `form-order`。事前レビューより後ろでも警告しない)。
- **frontmatter の鍵の順を守る** (`issue check` が警告。「1 件の形」の順)。手で書き換えて入れ替えない。
- **題の頭に「不具合:」を付けない** (検査なし。目安)。種別は `kind` で持つ。

### 置き場

```text
notes/40_issues/
  items/
    project-uuid.txt プロジェクトの識別子と、フォルダ名 (issue init が作る。commit する)
    todo/            未
    doing/           着手
    pending/         保留 (すぐには進めない)
    done/            済
    archived/        グループごと片付いた済
  _issues.html       一覧 (issue render ・ view が作る。commit しない)
  issues-legacy.html 旧方式の issues.html (移行したプロジェクトだけ)
```

<strong>状態を変えると、ファイルが隣のフォルダへ動く。</strong>手でファイルを動かさず、`issue set` を使う。

<strong>古い `project-id.txt` があるプロジェクトは、`issue init` を 1 回流す。</strong>乱数を変えずに `project-uuid.txt` へ移し、フォルダ名を `project_id` として書く。移したら commit する。移すまでは `issue check` が警告を出す (動きは変わらない)。

**課題 ・ 決定 ・ 選択肢の番号は、`~/.ai-agent-tools/numbers/` に予約してから使う** (道具が自動で行う)。同じ PC の同じユーザなら、worktree や別の clone の間でも重ならない。別の PC ・ クラウドとは共有しない。置き場の名前は `uuid_<project_uuid>_<プロジェクト id>` で、GitHub のリポジトリを作る ・ 名前を変える ・ プロジェクト id を変えるときに、手順は要らない。**プロジェクト id を変えるときは**、`project-uuid.txt` の `project_id` を新しい名前にし、旧名を `legacy_names:` に残す。

**自分のプロジェクトの試験の中で `issue` を起こすときは、環境変数 `AI_AGENT_TOOLS_TESTING=1` と、予約の置き場 `AI_AGENT_TOOLS_NUMBERS_DIR` (`tmp/` の下など) を渡す**。印があって置き場を渡し忘れると、`issue` は本物の置き場に書かずに、終了コード 1 で止まる。印が無いと、試験の予約が本物の置き場に残る。

### README から案内する

<strong>root の README には、`notes/40_issues/items/` の場所を文で書く。</strong>リンクにはしない (フォルダはページにならず、`_issues.html` は commit しないため)。見るときは `issue view` を使う、と添える。旧課題が無いプロジェクトは、ここまで。

**旧方式から移して、旧課題が 1 件以上あるときだけ**、`issues-legacy.html` へのリンクを足す。`issues-archive.html` へは張らない (`issues-legacy.html` からたどれる)。

### 1 件の形

```markdown
---
schema: 1
id: i261101-04
title: 題
group: グループ (章)
created: 2026-11-01
started: 2026-11-02 09:30   # issue set --state 着手 か --started が書く (JST)
closed: 2026-11-03 18:00    # issue set --state 済 か --closed が書く
from: 報告元          # issue new --from のときだけ
confirmed: false      # from と同時に付く。issue confirm で true にする
refs: 番号, 番号      # issue new --refs のときだけ
---

## 概要 (目的・背景・依頼)

本文 (--body)。--body 省略時は上の見出しと ## やること を自動で出す。--body が ## で始まらないときも頭に ## 概要 (目的・背景・依頼) を付ける。

## xxレビュー (yyyy-mm-dd hh:mm)

事前レビューなど、やることの前に置いてもよい。

## やること
- [済] やること 1
- [未] やること 2
    - [未] 字下げした行 (2 の中身)。これも 1 つのやることで、番号は上から通しで振る

## xxレビュー (yyyy-mm-dd hh:mm)

事後レビューなどは後ろに追記する (強く疑えるものは ⚠️、推測は ❔)。
```

**上の 5 つ (`schema` ・ `id` ・ `title` ・ `group` ・ `created`) は `issue new` が必ず書く。**`started` ・ `closed` は `issue set --state` のほか `--started` ・ `--closed` でも書ける (JST の `yyyy-mm-dd hh:mm`。`closed` は `yyyy-mm-dd` も可)。`version` ・ `released` (`yyyy-mm-dd hh:mm`) ・ `kind` ・ `note` は `issue set` の同名の引数が書く。`confirmed` は `issue confirm` が書き換える。**鍵の順は決まっている**: `schema` ・ `id` ・ `title` ・ `group` ・ `created` ・ `started` ・ `closed` ・ `from` ・ `confirmed` ・ `refs` ・ `version` ・ `released` ・ `kind` ・ `note` (`issue check` が見る。手で書くときも守る)。**状態はファイルのあるフォルダで表す**: `todo/` (未) ・ `doing/` (着手) ・ `pending/` (保留) ・ `done/` (済) ・ `archived/` (保管)。`issue set --state` がフォルダを動かす。

<strong>「やること」は、`## やること` の見出しの下に `- [未]` ・ `- [着手]` ・ `- [済]` の行で書く。</strong>これが正式な形で、**書くときは常にこの語の形**。**読むときは、markdown の書き方も受ける**: `- [ ]` は未、`- [x]` ・ `- [X]` は済として数える (括弧の中の空白は 1 つだけ。`- [] ` ・ `- [  ]` ・ `- [~]` ・ `- [保留]` など、これ以外の形は `issue check` がエラー)。着手の markdown の書き方は無い。**数えるのは、見出しに関係なく、ファイルの全行のうち、行頭 (字下げは可) が `- ` の行だけ**。`* [ ]` ・ `+ [ ]` ・ `1. [ ]` の行、コードフェンス (````` ・ `~~~`。開いた字と同じ字で閉じる。閉じないフェンスは、フェンスと見ず、前と同じに数える) の中の行、frontmatter の中の行、リンクの形の行 (`- [x](url)` ・ `- [ ](url)`)、`- [[ノート名]]` は数えない。本文や表の説明に例として書くときは、行頭を `- [` にしない (済にするのを止める。フェンスの中なら数えない)。`issue todo <id> --add <文>` は、やることが既にあれば最後のやることの次の行に、無ければ末尾に `## やること` を作って足す (済 ・ archived には足せない)。`--done` ・ `--doing` ・ `--undone <n>` で、上から数えて n 番目の状態を変える。**`issue todo` の書き換え (`--add` ・ `--done` ・ `--doing` ・ `--undone` ・ `--skip`) のたびに、そのファイルのやることの全行を語の形に直す** (`- [ ]` は `- [未]`、`- [x]` ・ `- [X]` は `- [済]`)。**差分が出る**。状態が変わらない操作 (`- [X]` の `--done`) でも直す。`issue set` など、やることを書き換えない操作は直さない。`issue new --body` に `## やること` と `- [未] …` を書いて立ててもよい。

**グループと決定。**`items/groups.txt` (1 行 1 グループ) があれば、それに無いグループは `issue new` が断り、`issue check` が警告する。決定は `decisions/` に 1 件 1 ファイルで、`issue decide new` が書く。frontmatter の鍵の順は `schema` ・ `id` ・ `title` ・ `parent` ・ `decided` ・ `chosen` (ここまでが必須) ・ `status` ・ `refs` ・ `replaces` ・ `legacy_ids`。

ファイル名は `<番号>-<件名>.md`。番号の規則は、共通ルール「課題の管理」のとおり。**ほかのプロジェクトからの報告による課題**は、`issue new --from <報告元>` で立てる。報告元の確認が取れたら `issue confirm` を打つ (済にする前でも後でもよい)。

### 主なコマンド

| コマンド | 何をするか |
|---|---|
| `issue new --title <題> --group <グループ>` | 課題を立てる。番号は自動で振る (`--id <番号>` を付ければ、その番号で作る)。`--refs` には課題 ・ 計画 ・ 調査の番号のほか、chat の発言の番号 (`#1923`) も並べられる |
| `issue list` | 未・着手の一覧 (`--state` ・ `--all` で変える。保留は `--state 保留`)。`--missing version,note` なら、その鍵のどれかを持たない課題だけ。`closed` があれば日時も表示し、`--json` でも参照できる |
| `issue show <id>` | 1 件を読む |
| `issue search <語>` | 本文から探す。決定も探す (親の課題が archived でも。`--group` を付けたら課題だけ)。既定は語の部分一致。`--regex` を付けると正規表現で探す (`"表\|幅"` 等)。どちらも英字の大小を区別しない。`closed` も表示・参照できる |
| `issue todo <id> --add <文>` | やることを足す。`--done <n>` ・ `--doing <n>` ・ `--undone <n>` で n 番目の状態を変える。`--skip <n> --by <誰> --reason <理由>` で n 番目を見送りにする |
| `issue set <id> --state 済` | 課題の状態を変える (フォルダを動かす)。着手にすると `started` を、済にすると `closed` を、JST の `yyyy-mm-dd hh:mm` で書く (`started` は最初の 1 回だけ。済から戻すと `closed` を消す。すでに済なら上書きしない)。`git mv` は rename だけを stage するので、日時の書き込みは stage 前の変更 (`RM`) として残る |
| `issue set <id> --state 保留` | 課題を保留にする (`pending/` へ動かす)。どの状態からでもでき、保留にした日時は書かない。詳しくは上の「すぐに進めない課題は、保留にする」 |
| `issue set <id> --closed "2026-11-18 17:45" --started "2026-11-17 09:00"` | `closed` ・ `started` を手で書く (値が空なら消す。形は `yyyy-mm-dd hh:mm`。`closed` は `yyyy-mm-dd` (日付だけ) も書ける) |
| `issue stats [--since <日>] [--until <日>] [--json]` | 日別に 立てた ・ 着手にした ・ 済にした ・ 残り の数を出す (消化の速さを測る)。保留は残りに数える。残りは、`closed` の無い済 (移行前の分など) を数えない近似で、その前の日の残りは少なめに出る。その件数は末尾 (`--json` では `undatedClosed`) に出る。残り ≠ 立てた累計 − 済にした累計 (差が `undatedClosed`) |
| `issue backfill-closed [--dry-run \| --apply]` | 既存の済の `closed` を、git の履歴 (済のフォルダに最後に入った commit の author の日時) から埋める。既定は `--dry-run`。一度に 10 件以上が現れた commit (移行) の分は飛ばす |
| `issue set <id> --version <版> --released "2026-11-17 11:30" --kind fix --note "説明"` | version ・ released ・ kind ・ note を書く (その行だけ。知らない鍵は残る。値が空ならその鍵を消す)。`--note` は複数行にでき、`note: \|` の塊で書く。`released` はハイフン区切りの `yyyy-mm-dd hh:mm` だけ |
| `issue confirm <id>` | 報告元の確認が取れたことを記録する。`--undo` で未に戻す。**済 (done/ ・ archived/) の課題にも効く** (確認が取れるのは済にしたあとのことが多い。フォルダは動かさない) |
| `issue set <id> --state 済 --unconfirmed` | `--unconfirmed` は、付けなくても同じ動き (今までの呼び出しを壊さないために残してある。決定 322-B)。報告元の確認 (`confirmed`) が未のまま済にすると、`confirmed: false` は残り、`[注意]` が出る (`--json` では `unconfirmed: true`)。やることの未・着手が残っているときは断る。`--state 済` 以外には付けられない。確認が未の済の課題は、`issue archive` で動かせない (確認してから) |
| `issue list --unconfirmed` | 報告元の確認が false の課題の一覧。保留 ・ 済 ・ archived も含む (`--state` ・ `--all` を付ければ、その範囲で絞る)。「済だが確認が未」を、あとでまとめて確かめるために使う |
| `issue archive <グループ>` | 全件が済のグループを `archived/` へ動かす。`issue archive <番号>` なら、済の課題 1 件だけを動かす。`issue archive --closed-before <yyyy-mm-dd>` なら、済にした日 (`closed`。無ければ立てた日) がその日より前の済の課題をまとめて動かす (`--dry-run` で先に一覧を見る。旧名の `--done-before` も受ける。両方を渡すと終了コード 5)。保管したグループにも、`issue new` で立てられる |
| `issue regroup <旧> <新>` | グループ名を一括で付け替える (済 ・ 保管も含む全部の課題の `group:` の行と、`groups.txt`)。`<新>` が既にあれば、まとまる (元には戻せない)。`--dry-run` は件数と番号だけを出し、書かない。決定の記録は変えない。commit しない |
| `issue check` | 課題ファイルを検査する。commit の前に流す。`--todo-max` ・ `--since` で書き方の警告 7 種を調整する (上の「やってはいけない書き方」)。済でない課題が `closed` を持つ警告の code は `closed-folder` (`--json` の `findings[].code` を読む側は、この名前を見る) |
| `issue render` ・ `issue view` | 一覧の HTML を作る (`view` は作って開く)。`--out` ・ id ・ `--group` を渡さない `render` は、`_issues.html` と保管の `_issues-archive.html` の両方を作り直す (中身が同じなら書かない。240-A)。`--all` は `_issues.html` に保管も含める指定。決定は、親の課題の下と、最後の「課題の外の決定」の章に出る |
| `issue choice next` | 選択肢の通し番号 (`202-A` の `202`) を 1 つ予約して出す。案を出す前に呼び、出た番号を使う (子セッションでも重ならない)。予約のほか、決定の `legacy_ids` と、決定の題の頭の番号 (`243: …`) も、使った番号として数える。番号を範囲で取っておく形は、下の「番号の範囲をまとめて予約する」 |
| `issue decide migrate` | 資料と課題に散っている過去の決定を `decisions/` へ移す (既定は `--dry-run`。`--apply` は書いたあとに確かめ、だめなら戻す。`--undo` で戻せる)。**先に課題を `issue migrate` で移しておく** |

引数の全体は `issue` を引数なしで呼ぶと出る。

### 番号の範囲をまとめて予約する

同じプロジェクトを 2 台の PC で触るときなど、選択肢の番号を範囲で分けて使うときは、始まりと個数を渡して予約する。予約は PC ごとなので、**先に、使う範囲を相手と知らせ合う**。別の PC の予約は、道具からは見えない。

```shell
issue choice next --from 530 --count 10
issue choice next
issue choice next --no-range
```

| 呼び方 | 動き |
|---|---|
| `--from 530 --count 10` | 530 〜 539 を予約し、範囲 (`530-539`) だけを出す。番号は取り出さない。範囲の中に、予約済み ・ 使用済みの番号が 1 つでもあれば、何も予約せずに終了コード 1 で断り、重なった番号を出す。個数は 100 まで、終わりは 9999 まで。始まりが今の最大以下のときは、予約したうえで警告する |
| 引数なし | 予約した範囲があれば、使い残しの小さい番号から 1 つ出す。使い残しは、日が過ぎても消えない。使い切ると、番号を出さずに終了コード 1 で止まるので、次の範囲を予約する。範囲を一度も予約していないプロジェクトでは、いつもどおり最大の次を出す |
| `--no-range` | 範囲を使わず、範囲の終わりも含めた最大の次を出す。別の PC の範囲に入ることは防げない |

`--json` を付けると、予約は `{"from":530,"to":539,"count":10}`、取り出しは `{"number":530}` の形になる。範囲を打ち間違えたときに取り消すコマンドは無い。1 つも使っていなければ、`~/.ai-agent-tools/numbers/` の下の、そのプロジェクトの `ranges/530-539/` を消すと戻る。予約や取り出しの途中で強制終了すると、ロックが残り、次から終了コード 1 で止まることがある。ほかに動いている `issue choice next` が無ければ、文に出た `ranges.lock` のフォルダを消すと戻る。

### 決定を記録する

選択肢で決めたことは、`issue decide` で `notes/40_issues/decisions/` に 1 件 1 ファイルで残せる。id は、親 (その決定を採った課題 ・ 計画 ・ 調査) の番号に `-d` と連番を付けたもの (`p261108-01-d1`)。

```shell
issue decide new --parent p261108-01 --title 進める順 --option "先に作る" --option "順に進める" --chosen A
issue decide list --parent p261108-01
issue decide show p261108-01-d1
```

**まだ決まっていない決定は、状態を付けて書く** (249-A)。`--status 答え待ち` (案を出して答えを待っている) ・ `--status 仮に決めた` (推奨で仮に決めた) を付け、`--chosen` には推す案を書く。決まったら `issue decide set <id> --status 決めた [--chosen <字>]` で変える (決めた日も今日になる)。過去の決定を移すときは、`issue decide migrate --apply --pending <旧番号,…> --provisional <旧番号,…>` で、名指しした番号をその状態で移す。一覧 (`_issues.html`) では、決めた以外の決定に状態の印が付く。

`--option` を書いた順に A ・ B ・ C … と振る。両方の案を選んだときは `--chosen A,B` とカンマで区切る。旧番号 (`171-A` 等) を残すときは `--legacy :<プロジェクト名>:171-A`、前の決定を覆すときは `--replaces <id>`。**置き換えた元の決定のファイルは消さない** (消すと、`issue check` が replaces の参照先を見つけられずに警告し、`--recheck` の候補にも戻る。237-A)。`issue check` が決定のファイルも検査する。チャットの選択肢の番号は、`issue choice next` で取る。

### 旧方式から移す

<strong>利用者の依頼を受けた、そのプロジェクトのセッションが行う。</strong>済と保管 (`issues-archive.html`) も含めて、全件を移す。済の課題も、過去の課題を探す材料になるため。

1. **前提を確かめる**: `issue --help` が呼べる。作業ツリーがきれいで、リモートと同じ (`git pull` 済み)。**別の PC に push していない課題の編集が無い**ことを利用者に確かめる。`items/` が無ければ `issue init` を流す (無いと、次の `issue migrate --dry-run` が終了コード 5 で止まる)
2. **数える**: `issue migrate --dry-run`。旧 `issues.html` と `issues-archive.html` から、状態ごとの数 (未 ・ 着手 ・ 済 ・ 保管) と、読めなかったものを出す。**本文を Markdown にして旧 HTML と比べ、本文の文字数とやることの数が食い違う課題も出す**。書き込まない。終了コード 1 なら、出た一覧を ai-agent-tools へ報告する (旧 HTML の作りが読めていない)
3. **移す**: `issue migrate --apply`。未は `todo/`、着手は `doing/`、済は `done/`、`issues-archive.html` の課題は `archived/` へ書く (番号と作成日は旧のまま)。**読めなかったものは書かない**ので、旧の記録を見て `issue new` ・ `issue todo` で書き写す。旧の記録が食い違う (済なのに未のやることがある等) ものがあると、何も書かずに止まる。どの状態にするかを利用者に聞き、`--state-override <番号>=<状態>,…` を付けて流し直す。**書いたあとに、読み直して旧 HTML と比べ、`issue check` を流す。だめなら、書いたものを全部消して元に戻し、終了コード 1 で止まる**。手で戻したいときは `issue migrate --undo` (`--apply` が書いたファイルだけを消す)
4. **数が合うか確かめる**: `--dry-run` で出た状態ごとの数 = `todo/` ・ `doing/` ・ `done/` ・ `archived/` のそれぞれの数。`issue check` が問題なし
5. **旧ファイルを残す**: `issues.html` を、書き換えずに `git mv` で `issues-legacy.html` へ改名する
6. **リンクを直す**: `text find --path . --recurse` で `issues.html` を探し、リンク先の名前だけを直す (README ・ ローカルルール ・ `check-public-allow.txt` 等)。README の案内は「README から案内する」のとおりにする
7. **検査して、利用者の指示で commit と push**: `html2md` ・ `check-markdown` ・ そのプロジェクトのテスト。**課題の移行は 1 commit にする**
8. **決定を数える** (課題の移行の commit の後): `issue decide migrate --dry-run`。資料 (`notes/` の HTML) の決定の表と、資料 ・ 課題の本文に出てくる `番号-字` (`96-A` 等) から、移す数を出す。書き込まない。**課題の移行が済んでいないと止まる**
9. **一覧を利用者に見せる**: 出た一覧のうち、「A とみなした」(案の表で、選んだ字が本文に無かった番号) と「字が割れた」(同じ番号に別の字が出てくる) を利用者に見せ、そのまま移してよいかを聞く。古い資料が番号を資料ごとに 1 から振っていたものは、`資料の番号/番号` の形で、資料ごとに別の決定になる
10. **決定を移す**: `issue decide migrate --apply`。`decisions/` へ書き、書いたあとに読み直しと `issue check` を流す。だめなら書いたものを全部消して、終了コード 1 で止まる。手で戻したいときは `issue decide migrate --undo`。何度流しても、既に移した旧番号は飛ばす
11. **両方を選んだ決定を見直す**: `issue decide migrate --dry-run --recheck`。移したときは 1 字しか選べなかったので、資料に「5-A と 5-B」「8-A・B」のように並べて書いた番号を、「見直しが要る」に出す。**一覧は候補**なので、資料を見て、両方を選んでいたものだけを `issue decide new --parent <親> --title … --option … --chosen A,B --replaces <id>` で置き換える
12. **画面と検索で確かめて、利用者の指示で commit と push**: `issue view` で、決定が課題の下と「課題の外の決定」の章に出ること、`issue search <語>` で決定も見つかることを見る。**決定の移行は、課題の移行とは別の 1 commit にする** (片方だけを戻せるため)

移す前に、元のプロジェクトに書かずに試すときは、ai-agent-tools の `tools/50_run/compare-migration/compare-decisions.ts <プロジェクトのフォルダ>` を使う。`notes/` を写し、写しで課題 → 決定の順に移して、読み直し ・ 検査 ・ 画面に出た数 ・ `--undo` までを確かめる。

> [!WARNING]
> <strong>複数の PC で使うプロジェクトは、移す PC を 1 台に決める。</strong>移す前に、全 PC で課題の編集を commit して push しておく。ほかの PC は、課題を触る前に、そのプロジェクトと ai-agent-tools ・ ai-agent-rules を pull し、`issue check` を流す。PC ごとに移すと、同じ課題が 2 度立つ。

未・着手が 0 件のプロジェクトは急がない。次に課題を立てるときに、利用者に移行を依頼してもらえばよい。

## 16. 画面を使う作業を 1 つずつにする（ui-lock）

<strong>画面 ・ マウス ・ キー ・ 前面の窓を使う作業を、全プロジェクトで 1 つずつにする。</strong>画面の試験 ・ 利用者に見せる確認 ・ Chrome の操作 ・ Playwright の有頭ブラウザが対象。名前付きミューテックス `Local\ai-interactive-desktop` を取ってからコマンドを流し、終わったら放す。

<strong>実装は 2 つある。</strong>入口は Rust 版 (`src/ui-lock-rs/target/release/ui-lock.exe`) があればそれを使い、無ければ TypeScript 版を bun (`bun:ffi`)、bun も無ければ node (`koffi`) で動かす。どれも同じロックと同じ `owner.json` を使うので、混ぜて使っても互いに守り合う。exe は `tools/20_build/build-ui-lock-rs.cmd` で作る (git には含めない)。

```shell
ui-lock run --timeout 10m -- bun tools/40_test/run-ui-tests.ts   # 取って流し、終わったら放す
ui-lock run --also "Local\fm-ui-tests" -- cargo test --test ui    # 古い名前も一緒に取る (移行中)
ui-lock status                                                     # 今の持ち主を見る
```

| オプション | 意味 |
|---|---|
| `--timeout <時間>` | 実行の上限。既定 `10m`。過ぎたら子のプロセスごと止めて放し、終了コード 4 |
| `--wait <時間>` | 取れるまで待つ上限。既定 `60m`。過ぎたら持ち主を出して終了コード 3。待つ間は 1 分ごとに持ち主を出す |
| `--toast` | 待つ間、5 分ごとに Windows のトーストでも知らせる。**既定は出さない** (トーストは、画面の試験を流している別のセッションの邪魔になりうる。決定 297-A)。値を取らない。環境変数 `UI_LOCK_NO_TOAST=1` があれば、`--toast` を付けても出さない。包まれた中 (待たない) では付けても無視する。`hold` には無い |
| `--also <名前>` | 一緒に取るロックの名前。何度でも書ける。1 つでも取れなければ全部を放して待つ (取り合いで固まらない) |

試験用の環境変数: `UI_LOCK_TOAST_SEC` はトーストの間隔 (秒。既定 300)、`UI_LOCK_TOAST_LOG` は、トーストを出す代わりにそのファイルへ 1 行足す。どちらも `--toast` があるときだけ働く。

時間は `30s` ・ `10m` ・ `1h` の形。終了コードは、子の終了コード ・ 1 (`status` で使用中) ・ 3 (待ちの上限) ・ 4 (実行の上限) ・ 5 (引数の誤り)。

持ち主 (プロジェクト ・ worktree ・ コマンド ・ 開始時刻 ・ pid ・ 上限) は `%LOCALAPPDATA%\ai-interactive-desktop\owner.json` に書き、放すときに消す。持ち主が放さずに死んだときは、OS が次へ渡し、取った側が「放棄」と出す。

Node ・ Rust ・ PowerShell のどれからでも、外側を `ui-lock run -- …` で包めば使える。

### 包まれた中から呼ぶ

`run` は子に `UI_LOCK_HELD=<ui-lock の pid>` を渡す。包まれた中で別の道具が `ui-lock run` を呼ぶと、その pid が持ち主で、しかも自分の祖先 (プロセスの親をたどって確かめる) なら、取らずにそのまま流す。待って固まらない。

### 利用者の画面操作を守る (hold ・ release)

```shell
ui-lock hold --kind user --pid 12345   # 利用者が使っている間、fm (pid 12345) のために取る
ui-lock release --pid 12345            # 放す
```

`hold` は裏に持ち役を起こしてすぐ戻る。取れれば 0、試験などが持っていれば**待たずに 1**。同じ pid でもう一度呼んでも 0 (持ったまま)。持ち役は、`--pid` のプロセスが消えるか `release` を受けたら放す。`owner.json` の `kind` は `user`、`forPid` に fm の pid が入り、`status` と待つ側には「利用者が使用中」と出る。

**利用者が持つ間に、待ちが `--evict-user-after` (既定 `10m`) を超えたら**、待つ側の `run` は名前付きイベント `Local\ai-interactive-desktop-quit-<fm の pid>` を立てる。fm はこのイベントを待ち、立ったら自分で終わる。終わり方 (保存 ・ 片付け) は fm が決める。

## 17. 試験の前にアプリを止める（prepare-test）

<strong>試験の前に、利用者が起動したアプリ (例: `fm.exe`) を止め、0 個になったことを確かめる。</strong>子のセッションが `Stop-Process` を直に打つと、Claude Code の自動判定に拒否されるため、1 つの名前の道具にした。利用者は `prepare-test` の名前だけを許可に足せばよい。計画は [prepare-test 計画](notes/10_plan/i261203-02-prepare-test.md)。

**止めてよい exe は、許可リスト `etc/prepare-test.ini` に書く** (このプロジェクトの直下。Git 管理外。**ファイルが無い、または空なら失敗し、何も止めない**)。書いていない名前は、止めずに断る。

```ini
; 止めてよい exe。名前は完全一致 (大小は区別しない)。パスは書かない
[allow]
exe = fm.exe
```

```shell
prepare-test fm.exe             # 許可リストにある fm.exe を全部止め、0 個になったことを確かめる
prepare-test fm.exe --dry-run   # 止めずに、止める対象 (PID) だけ出す
prepare-test fm.exe --json      # 結果を JSON で出す ({"ok":…,"results":[{name,found,stopped,remaining,others,newPids}]})
```

| オプション | 意味 |
|---|---|
| `--dry-run` | 止めずに、見つけた PID を出す |
| `--json` | 機械が読める形で出す |
| `--ini <ファイル>` | ini の場所を差し替える (試験用)。渡せるのは、このプロジェクトの `tmp/` の下のファイルだけ |

止める手順は次のとおり。

1. 名前が一致する、**自分のユーザの**プロセスの PID を集める。別のユーザの同名のプロセスは、止めず、数だけ報告する
2. 集めた PID 全部に、窓を閉じる要求を送り、最大 3 秒待つ (集めた PID が全部消えたら切り上げる)
3. 残っているものを強制終了する
4. 名前で 0 個になったことを、最大 5 秒確かめる。確かめの間に新しく起動されたものは、残りに数え、「新しく起動された」と分けて報告する

**終了コードは 0 ・ 3 ・ 4 ・ 5 ・ 6**。0 は、止めた (または元から 0 個)。3 は、ini が無い ・ 空 ・ 形が誤り。4 は、引数の誤り ・ 許可リストに無い名前 ・ `--ini` が `tmp/` の外 ・ Windows 以外。5 は、止めたあとに残りがある (権限が足りない ・ 止められない ・ 新しく起動された) か、**開けない分**がある。6 は、道具の内部の失敗 (Win32 を読み込めない ・ プロセスの表が壊れている ・ 構造体の位置がこの Windows と合わない (実行のたびの自己検査) ・ x64 以外)。プロセスは `NtQuerySystemInformation` の 1 回の表で一覧し、PID ・ 名前 ・ セッション番号を同じ時点で取る。区分は 3 つ: **自分** (SID が同じ。止める) ・ **別のユーザ** (SID が違う。止めない ・ 残りに数えない) ・ **開けない分** (トークンを開けず、自分と同じセッションにいる。止められない残りで、5)。トークンを開けなかった PID は、セッション番号で分ける (別のセッションなら別のユーザ)。同じセッションの別のユーザ (runas 等) は、開けない分に取り違える (既知の限界)。`--dry-run` は、開けない分があっても 0 のままで、報告に「本番なら終了コード 5 になる」を出す (`--json` は `wouldExit: 5`)。自分のユーザで見つからず、別のユーザの分だけあるときは、0 のまま標準エラーに [警告] を出す。bun は `bun:ffi`、node は `koffi` で呼ぶ (読み込めなければ 6)。**1 と 2 は使わない** (入口が bun も node も無いときに 1 を返し、Stop フックが 2 を「続ける」と読むため)。

> [!WARNING]
> <strong>許可リストは、この道具が信頼する設定。</strong>子のセッションが `etc/prepare-test.ini` を書き換えれば、許可を広げて、好きな exe を止められる (利用者の決定で、書き換えを防ぐ仕組みは作っていない)。止めると、その exe で作業中の内容は失われる。

## 18. Office 文書と PDF を読む（office）

<strong>Word ・ Excel ・ PowerPoint ・ PDF の文字を、UTF-8 で標準出力へ出す。</strong>AI が文書を読むための道具で、`text` と同じく、読むだけ。実装は Rust だけ (TypeScript 版は無い)。exe は `tools/20_build/build-office-rs.cmd` で作る (git には含めない)。課題は i261218-01。

```shell
office 資料.docx                      # 文字を出す
office a.xls b.pptx --timeout 30      # 2 つ以上のときは、各ファイルの前に「=== パス ===」の行を出す
```

| 形式 | 読み方 |
|---|---|
| doc ・ xls ・ ppt ・ docx ・ xlsx ・ pptx ほか | Windows の **IFilter** (`LoadIFilter`)。Office が入っていなくても、旧形式は Windows 標準の部品で読める。窓は出ない。IFilter は固まる ・ 落ちることがあるため、**1 ファイルごとに自分自身を子プロセスとして起こして読み**、`--timeout` (既定 60 秒) を過ぎたら子ごと止めて理由を返す。子が落ちても、次のファイルは読む。**日本語の doc は、IFilter が段落の先頭の文字を空で返して欠けることがある** (実測 12/19)。.doc で空のチャンクが出たときだけ、**Word の COM (PowerShell 経由) で開き直して読む** (Word が要る。窓は出ず、数秒かかる)。Word が使えないときは、IFilter の分を出し、「本文が欠けている疑い」を理由に書いて終了コード 1 |
| pdf | `pdftotext -enc UTF-8` を呼ぶ。**PATH に pdftotext が要る**。無ければ、その理由を返す (`-enc UTF-8` を付けないと日本語が落ちる) |

**終了コードは 0 ・ 1 ・ 2**。0 は全部読めた。1 は読めないもの ・ 途中までしか読めなかったもの (文字数の上限での打ち切り ・ 文字が 0 など) があった (ほかのファイルは読み、取れた分は出し、理由は標準エラー出力へ出す)。2 は使い方の誤り。ファイル名が `--` で始まるときは、`--` の後ろに書く (`office -- --odd.docx`)。

出てくる文字は、IFilter が返す順の平文で、Excel のセルの番地 ・ 表の形 ・ 書式は含まない (xls は数値が `12345.00` のように書式付きで出る)。壊れたファイルは、落ちずに理由を返す (パスワード付きは未実測)。

> [!WARNING]
> **旧形式 (xls ・ ppt ・ doc) は、IFilter の初期化の旗が 0 か、APPLY_INDEX_ATTRIBUTES (16) を含むときだけ文字が取れる** (実測。1 ・ 2 ・ 4 ・ 8 の単独や、1|2|4|8 = 15 のように 16 を含まない非 0 の旗では、チャンクが 0 で何も取れない。1|2|4|8|16 = 31 では取れる)。この道具は旗を 0 にしている。IFilter を自分で呼ぶ道具は、この点に注意する。

[^^](README.md)
