<#
	すべてのテストを順に実行する

	ツールが増えるたびにテストも増えるため、束ねる場所を 1 つ作った。
	個別に実行しないと通らないテストを残さないためのもので、
	それぞれのランチャーは単独でも実行できる。

	1 本でも失敗したら終了コード 1 を返す。知らない引数を受けたら、使える引数を出して終了コード 2 を返す。

	ps1 のテストは直接、ts のテストは bun（無ければ node）で走らせる。

	最後に convert-encoding --check でリポジトリ全体の文字コードと改行を見る。
	ここが落ちたら、テストが通っていても 1 を返す。

	-Online を付けると、このリポジトリの .md と .html に対する
	check-markdown ・ check-contrast も、最後に回す。
	check-markdown は GitHub の API を使い (認証なしは 60 回/時)、
	check-contrast はブラウザを起動するため、既定では回さない。

	-List は、走らせる試験の名前を出して終わる (中身は実行しない)。

	-IfChanged は、前の回に記録した commit (_run-all-times.json の commit) と
	いまの HEAD が同じなら、流さずに終わる (終了コード 0)。夜のタスクスケジューラ用 (ローカルルール第 7 章)。
	commit していない変更は、更新に数えない。

	-IfChanged のときは、出力を画面と、tools/40_test/_nightly-logs/ のログ (run-with-log.ps1、30 日分) の
	両方へ残す。夜に落ちたとき、落ちた理由を後から読める (i261119-01 の 276-A)。
#>
[CmdletBinding()]
param(
	[switch]$Online,
	[switch]$List,
	[switch]$IfChanged,
	# 知らない引数を受け止めて、使える引数を出して止める (r261109-01 の 199-A)
	[Parameter(ValueFromRemainingArguments = $true)]
	[string[]]$Unknown
)
if ($Unknown) {
	[Console]::Error.WriteLine("知らない引数: $($Unknown -join ' ')")
	[Console]::Error.WriteLine('使える引数: -Online ・ -List ・ -IfChanged (どれも省ける)')
	exit 2
}

# コンソールのコードページは変えない（窓に残り、隣のプロセスを化けさせる）。
# リダイレクトされている分だけ、UTF-8 で読み書きするよう個別に差し替える
$utf8 = New-Object System.Text.UTF8Encoding($false)
if ([Console]::IsOutputRedirected) {
	$w = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
	$w.AutoFlush = $true
	[Console]::SetOut($w)
}
if ([Console]::IsErrorRedirected) {
	$w = New-Object System.IO.StreamWriter([Console]::OpenStandardError(), $utf8)
	$w.AutoFlush = $true
	[Console]::SetError($w)
}
if ([Console]::IsInputRedirected) {
	[Console]::SetIn((New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)))
}

$ErrorActionPreference = 'Stop'

<#
	NodeTarget を持つものは node でも回す。

	本番のランチャーは bun を優先するため、bun が入っている環境では
	**node で 1 ケースも回らない**。移植版は node でも動くことになっているので、
	そちらでも確かめる（runners/ の当て木を -Target に渡す）。
#>
$Suites = @(
	@{ Name = 'html2md'; Script = 'run-tests.ps1'; NodeTarget = 'runners\html2md-node.cmd' },
	# html2md の作成日 ・ 更新日の検査。警告（▲）は golden の期待値に入らないため別に見る
	@{ Name = 'html2md の日付の検査'; Script = 'run-html2md-date-tests.ts' },
	@{ Name = 'html2md の書き出し'; Script = 'run-html2md-write-tests.ts' },
	# html2md の断片の変換 (convertFragment)。issue の移行が課題の本文を変換するための入口 (p261106-01 の 157-A)
	@{ Name = 'html2md の断片の変換'; Script = 'run-html2md-fragment-tests.ts' },
	# 「HTML に無い文言」の検査。callout の中の表の区切り行 (> |---|---|) を付け足しとみなさない
	@{ Name = 'html2md の文言の検査'; Script = 'run-html2md-extra-tests.ts' },
	@{ Name = 'transcribe'; Script = 'run-transcribe-tests.ts'; TimeoutSec = 300 },
	# 会話ログから公開用の HTML を作る。伏せ字は 2 段目の検査まで見る
	@{ Name = 'history2html'; Script = 'run-history2html-tests.ts' },
	# ビューアをブラウザ 3 種で確かめる（PlayWright 共有環境）。材料を作って渡すだけなので 1 周でよい
	@{ Name = 'history2html のビューア'; Script = 'run-history2html-viewer-tests.ts'; Once = $true; TimeoutSec = 600 },
	@{ Name = 'convert-audio'; Script = 'run-convert-audio-tests.ts' },
	# 複数の場所から書き換えられるリポジトリの同期。裸のリポジトリと clone 2 つで、ロック ・ 衝突 ・ 時間切れまで見る
	@{ Name = 'safe-push'; Script = 'run-safe-push-tests.ts'; TimeoutSec = 900 },
	# 取り込みの途中で止まった後の次の回 (i261227-02 の 364-A)。半端な中身を送らないことと、誤って止めないことを見る
	@{ Name = 'safe-push (途中で止まった後)'; Script = 'run-safe-push-stop-tests.ts'; TimeoutSec = 900 },
	# 途中で止まった取り込みを戻すコマンド --recover (i261227-02 の 366-A)。控える前に書き換えないことと、分からないときに止まることを見る
	@{ Name = 'safe-push (戻すコマンド)'; Script = 'run-safe-push-recover-tests.ts'; TimeoutSec = 900 },
	# src/ を直す前に試験を変えていなければ知らせるフック (i261111-04)。一時の git リポジトリで、知らせる・知らせない・壊れた入力・登録を見る
	@{ Name = 'remind-test-first'; Script = 'run-remind-test-first-tests.ts' },
	# 課題管理ツール issue のフェーズ 1: 課題ファイルの形と issue check。小さなプロジェクトを tmp/ に作って検査する
	@{ Name = 'issue'; Script = 'run-issue-tests.ts' },
	# 課題管理ツール issue のフェーズ 2 の前半: init ・ new (番号の予約と同時実行を含む) ・ show ・ list
	@{ Name = 'issue (操作)'; Script = 'run-issue-ops-tests.ts' },
	# 課題管理ツール issue のフェーズ 2 の後半: set (git mv と「済」の拒否) ・ todo ・ search ・ archive ・ unarchive
	@{ Name = 'issue (更新の操作)'; Script = 'run-issue-edit-tests.ts' },
	# issue の「やること」が、markdown の - [ ] ・ - [x] も数える・書き換えで行の書き方を保つ (i261205-01。決定 298-1-A ・ 298-2-A)
	@{ Name = 'issue (やること の md の形)'; Script = 'run-issue-todo-md-tests.ts' },
	# issue todo --skip (見送り) と、見送りの行の検査 todo-skip (i261219-01。決定 318-A ・ 319-A)
	@{ Name = 'issue (見送り --skip)'; Script = 'run-issue-skip-tests.ts' },
	@{ Name = 'issue (--add の状態の語 ・ todo-log)'; Script = 'run-issue-addlog-tests.ts' },
	@{ Name = 'issue (--add の出力 ・ todo-echo)'; Script = 'run-issue-addout-tests.ts' },
	@{ Name = 'issue (regroup)'; Script = 'run-issue-regroup-tests.ts' },
	# 課題を保留にする (pending/): new ・ set ・ list ・ search ・ check ・ archive ・ backfill-closed ・ migrate ・ stats ・ HTML (i261225-03)
	@{ Name = 'issue (保留)'; Script = 'run-issue-pending-tests.ts' },
	# 課題管理ツール issue の済にした日 (closed) ・ 着手にした日 (started): set の書き込み ・ check ・ archive --closed-before ・ stats ・ backfill-closed (i261120-01。決定 287-D)
	@{ Name = 'issue (done)'; Script = 'run-issue-done-tests.ts' },
	# ps1 の試験 (html2md ・ text ・ convert-encoding) を、素の Windows PowerShell 5.1 (bun ・ node の入口) と psh の両方で流して、全件が通ること (i261119-01。夜 3 時のタスクが素で流す)
	# 道具を bun と node の両方で起こす確かめは、この試験の中で行う。外側の処理系を変えても中は同じなので、1 周でよい (i261226-01 の 362)
	@{ Name = 'ps1 の試験 (素の PowerShell ・ psh)'; Script = 'run-plain-powershell-tests.ts'; Once = $true; TimeoutSec = 900 },
	# 課題管理ツール issue のフェーズ 3a: render (Markdown → HTML ・ 画像 ・ --standalone ・ 同じ中身なら書かない)
	@{ Name = 'issue (render)'; Script = 'run-issue-render-tests.ts' },
	# 課題管理ツール issue のフェーズ 3b: view (開く) ・ 更新の操作の最後の自動の作り直し ・ check の .gitignore の検査
	@{ Name = 'issue (view)'; Script = 'run-issue-view-tests.ts' },
	# 課題 i261216-01: src/issue/main.ts を分ける前後で、--help・代表コマンドの出力・誤り時の stderr と終了コードが変わらないことを見る
	@{ Name = 'issue (出力の固定)'; Script = 'run-issue-output-tests.ts' },
	# issue を同じプロセスで呼ぶ部品: 本物の課題に向いたら止まる守り ・ 呼んだ後の戻し ・ 子で起こしたときと同じ動き (i261226-01 の 362-A)
	@{ Name = 'issue (同じプロセスで呼ぶ部品)'; Script = 'run-issue-in-process-tests.ts' },
	# 課題管理ツール issue の移行 (p261106-01 のフェーズ 1): 旧 HTML の読み取りと migrate --dry-run
	@{ Name = 'issue (migrate)'; Script = 'run-issue-migrate-tests.ts' },
	# 課題管理ツール issue の決定の記録 (p261108-01): decide new ・ list ・ show と、check の decisions/ の検査
	@{ Name = 'issue (決定)'; Script = 'run-issue-decide-tests.ts' },
	@{ Name = 'issue (決定の移行)'; Script = 'run-issue-decide-migrate-tests.ts' },
	# 課題管理ツール issue の番号の予約の共有 (p261109-01): project-uuid.txt ・ worktree の間の予約 ・ choice next ・ 古い予約の削除
	@{ Name = 'issue (番号の予約)'; Script = 'run-issue-numbers-tests.ts' },
	# 選択肢の番号の範囲の予約 (i261227-04): choice next --from --count ・ 範囲からの取り出し ・ 使い切り ・ --no-range
	@{ Name = 'issue (番号の範囲の予約)'; Script = 'run-issue-choice-range-tests.ts' },
	# 一括実行の時間の上限そのもの。止める相手は、このテストが起動する眠るだけの node
	@{ Name = '試験の時間の上限'; Script = 'run-timeout-tests.ts' },
	# 一括実行の部品: 起動に失敗しても残りを続ける ・ 失敗した回を足していく (決定 324-A ・ 329-A)
	@{ Name = '一括実行の部品'; Script = 'run-suite-runner-tests.ts' },
	# 試験中の印があるのに置き場の指定が無ければ、道具が止まる ・ 印の付け忘れ (i261227-01 の決定 370-A)
	@{ Name = '試験中の印と置き場'; Script = 'run-test-place-tests.ts' },
	# 起動の時間から倍率を決め、上限と待ちを延ばす (i261226-01 の決定 341-A)
	@{ Name = '起動の時間と倍率'; Script = 'run-startup-factor-tests.ts' },
	# 夜の全件の途中で親が止められたら、本体も止まり、中断と記録する (i261221-01 の決定 339-A)。写しを tmp/ に作って流す
	@{ Name = '一括実行の中断'; Script = 'run-interrupt-tests.ts'; TimeoutSec = 300 },
	# 試験の間の PC の負荷の記録: 値 ・ ホスト名 ・ 終了コードを変えない ・ 記録のプロセスが残らない (i261221-01 の決定 337-A)
	@{ Name = '負荷の記録'; Script = 'run-load-recorder-tests.ts'; TimeoutSec = 300 },
	@{ Name = 'convert-encoding'; Script = 'run-convert-encoding-tests.ps1'; NodeTarget = 'runners\convert-encoding-node.cmd' },
	@{ Name = 'text'; Script = 'run-text-tests.ps1'; NodeTarget = 'runners\text-node.cmd' },
	@{ Name = 'text replace'; Script = 'run-text-replace-tests.ts' },
	@{ Name = 'check-markdown'; Script = 'run-check-markdown-tests.ts' },
	@{ Name = 'text の名前'; Script = 'run-text-names-tests.ts' },
	@{ Name = 'html2md の入力の文字コード'; Script = 'run-html2md-encoding-tests.ts' },
	@{ Name = '共通の書き込み'; Script = 'run-write-atomic-tests.ts' },
	@{ Name = '後始末の再試行 (試験の部品)'; Script = 'run-remove-dir-retry-tests.ts' },
	@{ Name = 'issue (決定の状態)'; Script = 'run-issue-decide-status-tests.ts' },
	# psh のテストだけ ts で書いてある。道具自体が PowerShell を呼ぶため、
	# テストまで ps1 にすると道具が壊れたときにテストも動かせない。
	# ExeTarget は Rust 版（計画 p260929-01）。同じテストを PSH_TEST_TARGET で当てる
	@{ Name = 'psh'; Script = 'run-psh-tests.ts'; ExeTarget = 'src\psh-rs\target\release\psh.exe'; ExeEnv = 'PSH_TEST_TARGET' },
	# xx（内部ツール。計画 p261027-01）。子プロセスを起こして、終了コード ・ 標準入力 ・ 文字コードを見る。
	# 判定と名前の解決の単体の確かめは src\xx の cargo test
	@{ Name = 'xx'; Script = 'run-xx-tests.ts'; ExeTarget = 'src\xx\target\release\xx.exe'; ExeEnv = 'XX_TEST_TARGET' },
	# cc.cmd が起動の前に呼ぶ、~/.claude.json への登録。本物の ~/.claude.json は触らない
	@{ Name = 'cc-register'; Script = 'run-cc-register-tests.ts' },
	# cc.cmd。claude を代役（rustc で作る）に差し替え、環境変数の削除・登録・起動を見る。窓が一瞬開いて閉じる
	@{ Name = 'cc'; Script = 'run-cc-tests.ts' },
	# node でも動くかの確認。ランチャーは bun が無ければ node に落ちるため、
	# bun でしか試していないと bun の無い環境で初めて落ちる
	@{ Name = 'node で動くか'; Script = 'run-node-tests.ts' },
	# check ツール。ps1 から移植したので、ps1 版との突き合わせも見る
	@{ Name = 'check ツール'; Script = 'run-check-tools-tests.ts' },
	# 公開前の検査。誤検出の件数まで見る（拾いすぎると道具ごと使われなくなる）
	@{ Name = 'check-public'; Script = 'run-check-public-tests.ts' },
	# UTF-8 セーフなページャー。対話操作（キー入力での画面遷移）は
	# 自動化せず、出力先が端末でないときの素通し経路だけを確かめる
	@{ Name = 'less'; Script = 'run-less-tests.ts' },
	@{ Name = 'cc ・ cx ・ ag の共通部'; Script = 'run-agent-launch-tests.ts' },
	@{ Name = 'ag-trusted'; Script = 'run-ag-trusted-tests.ts' },
	@{ Name = 'cc ・ cx ・ ag の入口と番人'; Script = 'run-agent-entry-tests.ts' },
	# プロセス一覧（ツリー表示）。bun:ffi 必須で node には代わりが無いため、
	# node で走らせたときは「bun が必要です」で終わることだけ確かめる
	@{ Name = 'psls'; Script = 'run-psls-tests.ts' },
	# 画面を使う作業のロック。試験用の名前と置き場で、本物のロックに触らない
	@{ Name = 'ui-lock'; Script = 'run-ui-lock-tests.ts'; TimeoutSec = 300; ExeTarget = 'src\ui-lock-rs\target\release\ui-lock.exe'; ExeEnv = 'UI_LOCK_TEST_TARGET' },
	# office (Rust 版だけ。課題 i261218-01)。IFilter と pdftotext で文字を取る。試料は fixtures/office
	@{ Name = 'office'; Script = 'run-office-tests.ts'; ExeTarget = 'src\office-rs\target\release\office.exe'; ExeEnv = 'OFFICE_TEST_TARGET' },
	# HTTP で受けたコマンドを新しい窓で起動する。テスト中に窓が一瞬開いて閉じる
	@{ Name = 'spawn-server'; Script = 'run-spawn-server-tests.ts'; TimeoutSec = 300 },
	# 試験の前に、許可リスト (etc/prepare-test.ini) にある exe を止める。止める部分は差し替えて試験し、
	# 実プロセスは ping.exe の試験だけの名前のコピーを止める (利用者の実プロセスには触れない)
	@{ Name = 'prepare-test'; Script = 'run-prepare-test-tests.ts' },
	# このリポジトリの HTML が共通ルール（戻るリンク ・ 目次 ・ 日付 ・ README からのリンク等）に沿っているか
	@{ Name = 'HTML のルール'; Script = 'check-html-rules.ts' },
	# 地の直書き (グラデーション ・ var() の前に色だけの地) の検査と、直す道具 (fix-html-bg.ts) の判定
	@{ Name = 'HTML の地の直書き'; Script = 'run-html-bg-tests.ts' },
	# 型チェック。bun も node も型を見ないため、ここでしか食い違いが出ない
	@{ Name = '型チェック'; Script = 'run-tsc-tests.ps1' },
	# run-all-tests.ps1 自身の -Online (一覧を出すだけで、API もブラウザも使わない)
	@{ Name = 'run-all-tests の -Online'; Script = 'run-all-tests-online-tests.ts' },
	# 夜の全件の出力を、画面とログのファイルの両方へ残す (i261119-01 の 276-A)
	@{ Name = 'run-with-log'; Script = 'run-with-log-tests.ts' }
)

# -Online のときだけ回す、外の道具を使う検査 (i260910-03、68-A)。
# 引数の {root} はこのリポジトリの root に置き換える
$OnlineSuites = @(
	@{ Name = 'check-markdown'; Command = 'check-markdown'; ArgLine = '"{root}" -r'; TimeoutSec = 300 },
	@{ Name = 'check-contrast'; Command = 'check-contrast'; ArgLine = '-Path "{root}" -Recurse'; TimeoutSec = 600 }
)

if ($List) {
	foreach ($suite in $Suites) { Write-Host $suite.Name }
	if ($Online) {
		foreach ($suite in $OnlineSuites) { Write-Host ($suite.Name + ' (-Online)') }
	}
	exit 0
}

<#
	ts のテストを走らせる処理系。

	**入っているものすべてで回す。**ランチャーは bun が無ければ node に
	落ちるため、片方でしか試していないと、もう片方の環境で初めて落ちる。
	node は TypeScript を型注釈の除去だけで走らせる（strip-only）ので、
	bun では通る書き方が node では通らないことがある。
#>
$TsRunners = @()
if (Get-Command bun -ErrorAction SilentlyContinue) { $TsRunners += 'bun' }
if (Get-Command node -ErrorAction SilentlyContinue) { $TsRunners += 'node' }

<#
	bun が入っているか。

	**node は必ずある前提**（このプロジェクトの大前提）。
	bun が無ければランチャーは node に落ちるため、既定の 1 周がそのまま
	node になる。**そのとき 2 周目を回すと、同じものを 2 回見ることになる。**
#>
$HasBun = [bool](Get-Command bun -ErrorAction SilentlyContinue)
$FirstRunner = if ($HasBun) { 'bun' } else { 'node' }

$failed = @()

<#
	1 本ごとの時間の上限（秒）。共通ルール「試験には時間の上限を付ける」。
	超えたら、子孫ごと止めて ⏱️ 時間切れとして次へ進む（invoke-with-timeout.ps1）。
	上限は、ふつうにかかる時間の数倍にする。重い試験は、Suites の TimeoutSec で個別に決める。

	実測 (2026-10-25。1 本の最長): ビューア 90 秒 ・ transcribe 80 秒 ・ safe-push 58 秒 ・ そのほか 25 秒以下。
	既定 120 秒 (最長の約 5 倍)。ビューア 600 秒 ・ transcribe 300 秒 (どちらも 4 〜 7 倍) ・ safe-push 900 秒 (時間切れを待つ試験を足した。4 倍の PC で node 43 分 ・ bun 48 分。i261227-02) ・ safe-push (途中で止まった後) 900 秒 (4 倍の PC で 7 〜 9 分、1 倍で 2 分ほどの見込み。git の起動が 5 倍遅い夜でも、4 倍の PC で 41 分の見込み)
	どれも速い PC での値。遅い PC では、始めに測った起動の時間から倍率を出して延ばす (startup-factor.ps1。決定 341-A)
#>
$DefaultTimeoutSec = 120
$Invoke = Join-Path $PSScriptRoot 'invoke-with-timeout.ps1'
# 今動いている PowerShell で、ps1 の試験も動かす（上限を付けるには、別のプロセスにする必要がある）
$PsExe = (Get-Process -Id $PID).Path

# 空白を含む値は " で囲む（Start-Process は引数を囲まずにつなぐため）
function Quote([string]$s) {
	if ($s -match '\s') { return '"' + $s + '"' }
	return $s
}

<#
	所要時間の記録と、進み具合 (共通ルール「長い試験は、進み具合を報告する」)。
	_run-all-times.json: 前の回の 1 本ごとの時間と全体の時間。終わるたびに書き直す。始めに読んで、終わりの見込みを出す
	_run-all-progress.json: いまの回の進み具合 (開始 ・ 見込み ・ 終わった本数 ・ いま流している試験)。背面で流すときの報告に使う
	_run-all-failures.jsonl: 失敗した回だけを、1 行 1 件で足していく (終わりの日時 ・ commit ・ 失敗の名前)。
		途中で親が止められた回は、interrupted (止まった所) を付けて足す。その回は _run-all-times.json を書かない
	_load-logs/: 試験の間の PC の負荷を、15 秒ごとに 1 行ずつ残す (load-recorder.ps1。30 日分)。遅くなった回の原因を調べるため
	どれも先頭 _ で Git の管理外。どの PC の回かを分けられるよう、ホスト名も残す
#>
$TimesFile = Join-Path $PSScriptRoot '_run-all-times.json'
$FailuresFile = Join-Path $PSScriptRoot '_run-all-failures.jsonl'
$ProgressFile = Join-Path $PSScriptRoot '_run-all-progress.json'
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
$Started = Get-Date
$RunWatch = [System.Diagnostics.Stopwatch]::StartNew()
$Times = [ordered]@{}
$Previous = $null
try {
	if (Test-Path -LiteralPath $TimesFile) { $Previous = [System.IO.File]::ReadAllText($TimesFile, $Utf8NoBom) | ConvertFrom-Json }
} catch {
	Write-Host ('前の回の所要時間を読めませんでした (記録なしとして続けます): ' + $_.Exception.Message) -ForegroundColor Yellow
}
$ExpectedSec = if ($null -ne $Previous -and $Previous.totalSec -gt 0) { [double]$Previous.totalSec } else { 0 }

# いまの commit。git が無い ・ 読めないときは空 (そのときは -IfChanged でも流す)
$HeadCommit = ''
try {
	$HeadCommit = (& git -C (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) rev-parse HEAD 2>$null | Select-Object -First 1)
	if ($null -eq $HeadCommit) { $HeadCommit = '' }
} catch { $HeadCommit = '' }
if ($IfChanged -and $HeadCommit -ne '' -and $null -ne $Previous -and $Previous.commit -eq $HeadCommit) {
	Write-Host ('=== ' + (Get-Date).ToString('MM/dd HH:mm') + ' 前の回 (' + $Previous.finished + ') から更新が無いので、流しません ===') -ForegroundColor Cyan
	exit 0
}

# 夜の全件 (-IfChanged) は、出力を画面とログの両方へ残す (i261119-01 の 276-A、決定 i261119-01-d1)。
# 残さないと、落ちても落ちた名前しか分からない。自分自身を run-with-log.ps1 の子として流し直す
if ($IfChanged -and $env:RUN_ALL_TESTS_LOGGING -ne '1') {
	$forward = '-IfChanged'
	if ($Online) { $forward += ' -Online' }
	$env:RUN_ALL_TESTS_LOGGING = '1'
	# 本体に、見張る親 (ログを書くこのプロセス) の番号を渡す (i261221-01 の決定 339-A)
	$env:RUN_ALL_TESTS_PARENT = [string]$PID
	try {
		& (Join-Path $PSScriptRoot 'run-with-log.ps1') -Script $PSCommandPath -ArgumentLine $forward -LogDir (Join-Path $PSScriptRoot '_nightly-logs') -KeepDays 30
		exit $LASTEXITCODE
	} catch {
		if ($global:RunWithLogStarted) {
			# 子はもう流れている。流し直すと、全件が同時に 2 組走る。子の終了コード (分からなければ 1) で終える
			Write-Host ('出力の記録の途中で失敗しました (流し直しません): ' + $_.Exception.Message) -ForegroundColor Red
			exit $(if ($null -ne $global:RunWithLogExitCode) { [int]$global:RunWithLogExitCode } else { 1 })
		}
		# 子を起動する前の失敗 (置き場が作れない等) は、記録なしで流す
		Write-Host ('出力の記録を始められません (記録なしで続けます): ' + $_.Exception.Message) -ForegroundColor Yellow
	}
}

# 1 本を走らせる Invoke-Suite ・ 失敗した回を足していく Add-FailureRecord ・ ホスト名 ・ 負荷の記録
. (Join-Path $PSScriptRoot 'suite-runner.ps1')

function Write-Progress-File([string]$current) {
	$data = [ordered]@{
		# 負荷の記録が、別の回の進み具合を読まないように、流しているプロセスの番号を書く
		pid = $PID
		started = $Started.ToString('yyyy-MM-dd HH:mm:ss')
		expectedSec = $ExpectedSec
		elapsedSec = [math]::Round($RunWatch.Elapsed.TotalSeconds, 1)
		done = $Times.Count
		current = $current
	}
	try { [System.IO.File]::WriteAllText($ProgressFile, ($data | ConvertTo-Json), $Utf8NoBom) } catch { }
}

Write-Host ('=== 開始 ' + $Started.ToString('MM/dd HH:mm') + ' (' + (Get-RecordHostName) + ') ===') -ForegroundColor Cyan
if ($ExpectedSec -gt 0) {
	$minutes = [math]::Ceiling($ExpectedSec / 60)
	Write-Host ('  見込み: 約 ' + $minutes + ' 分 → ' + $Started.AddSeconds($ExpectedSec).ToString('HH:mm') + ' ごろに終わる (前の回 ' + $Previous.finished + ' の記録から)') -ForegroundColor Cyan
} else {
	Write-Host '  見込み: 前の回の所要時間の記録なし (この回の分を記録する)' -ForegroundColor Cyan
}

# 夜の回だけ、親が止められたら本体も止まるように見張る。手元の窓に前の回の番号が残っていても、手で流す回は見張らない。
# 番号は、試験の子へ渡さないよう消す
if ($IfChanged) { Watch-LogParent $env:RUN_ALL_TESTS_PARENT }
$env:RUN_ALL_TESTS_PARENT = $null

# 起動の時間を測り、上限と試験の中の待ちを延ばす倍率を決める (i261226-01 の決定 341-A)。測れなくても、今までの上限で流す
$StartupMs = @()
try {
	$StartupMs = @(Measure-StartupMs)
	$TimeFactor = Get-TimeFactor $StartupMs
	Write-Host ('  起動の時間: ' + ($StartupMs -join ' ・ ') + ' ミリ秒 → 時間の上限を ' + $TimeFactor + ' 倍にする') -ForegroundColor Cyan
} catch {
	Write-Host ('起動の時間を測れませんでした (時間の上限は延ばしません): ' + $_.Exception.Message) -ForegroundColor Yellow
}

# 試験の間の PC の負荷を、裏で記録する (i261221-01 の決定 337-A)。どう終わっても止めるため、ここから最後までを try で囲む。
# 囲みの中は、差分を小さくするため字下げしていない
$LoadRecorder = Start-LoadRecorder -LogDir (Join-Path $PSScriptRoot '_load-logs') -ProgressFile $ProgressFile
try {

foreach ($suite in $Suites) {
	$path = Join-Path $PSScriptRoot $suite.Script
	if (-not (Test-Path -LiteralPath $path)) {
		Write-Host ('テストが見つかりません: ' + $suite.Script) -ForegroundColor Red
		$failed += $suite.Name
		continue
	}

	if ($suite.Script -like '*.ts') {
		if ($TsRunners.Count -eq 0) {
			Write-Host ('bun か node が必要です: ' + $suite.Script) -ForegroundColor Red
			$failed += $suite.Name
			continue
		}
		# 入っている処理系すべてで回す。片方で通っても、もう片方で落ちうる。
		# Once は、試験を流す処理系に左右されないもの。1 周目だけ回す。
		# 外の道具（ブラウザ等）を呼ぶだけのものと、中で両方の処理系を起こすもの（ps1 の試験）が当たる
		$runners = if ($suite.ContainsKey('Once')) { @($TsRunners[0]) } else { $TsRunners }
		foreach ($runner in $runners) {
			Write-Host ('--- ' + $suite.Name + '（' + $runner + '）') -ForegroundColor DarkGray
			Invoke-Suite $suite $runner (Quote $path) ($suite.Name + '（' + $runner + '）')
		}

		# exe 版（Rust）も同じテストで回す。呼び出し元が bun のときと node のときで
		# 動きが変わりうる（bun は窓のコードページを変える）ので、両方から呼ぶ。
		# ビルドしていなければ飛ばすが、黙って成功にはしない
		if ($suite.ContainsKey('ExeTarget')) {
			$exePath = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) $suite.ExeTarget
			if (Test-Path -LiteralPath $exePath) {
				foreach ($runner in $TsRunners) {
					Write-Host ('--- ' + $suite.Name + '（exe・呼び出し元 ' + $runner + '）') -ForegroundColor DarkGray
					Set-Item -Path ('env:' + $suite.ExeEnv) -Value $exePath
					Invoke-Suite $suite $runner (Quote $path) ($suite.Name + '（exe・' + $runner + '）')
					Remove-Item -Path ('env:' + $suite.ExeEnv)
				}
			} else {
				Write-Host ('--- ' + $suite.Name + '（exe）: ビルドしていないので飛ばしました（' + $suite.ExeTarget + '）') -ForegroundColor Yellow
			}
		}
		continue
	}

	# 既定で回す。ランチャーが bun を優先するので、bun があれば bun
	Write-Host ('--- ' + $suite.Name + '（' + $FirstRunner + '）') -ForegroundColor DarkGray
	Invoke-Suite $suite $PsExe ('-NoProfile -ExecutionPolicy Bypass -File ' + (Quote $path)) ($suite.Name + '（' + $FirstRunner + '）')

	# node でも回す。bun が無ければ上が既に node なので、そのときは回さない
	if ($HasBun -and $suite.ContainsKey('NodeTarget')) {
		$target = Join-Path $PSScriptRoot $suite.NodeTarget
		if (Test-Path -LiteralPath $target) {
			Write-Host ('--- ' + $suite.Name + '（node）') -ForegroundColor DarkGray
			Invoke-Suite $suite $PsExe ('-NoProfile -ExecutionPolicy Bypass -File ' + (Quote $path) + ' -Target ' + (Quote $target)) ($suite.Name + '（node）')
		}
		else {
			Write-Host ('node 用の当て木がありません: ' + $target) -ForegroundColor Red
			$failed += ($suite.Name + '（node）')
		}
	}
}

# -Online: 外の道具 (GitHub の API ・ ブラウザ) を使う検査。root は空白を含まない前提で " で囲む
if ($Online) {
	$onlineRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
	foreach ($suite in $OnlineSuites) {
		$cmd = Get-Command $suite.Command -ErrorAction SilentlyContinue
		if ($null -eq $cmd) {
			Write-Host ('見つかりません: ' + $suite.Command) -ForegroundColor Red
			$failed += $suite.Name
			continue
		}
		Write-Host ('--- ' + $suite.Name + ' (-Online)') -ForegroundColor DarkGray
		Invoke-Suite $suite $cmd.Source ($suite.ArgLine.Replace('{root}', $onlineRoot)) ($suite.Name + ' (-Online)')
	}
}

# このリポジトリ自身が文字コードと改行の規約を守っているかを見る。
# 編集の道具によっては BOM や改行が落ちるため、テストと同じ場所で検査する
Write-Host ''
Write-Host '=== 文字コードと改行の検査 ===' -ForegroundColor Cyan
Write-Progress-File '文字コードと改行の検査'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
# 移植版を呼ぶ。C# 版は突き合わせ用で、ビルドしていない環境もある
& (Join-Path $Root 'bin\convert-encoding.cmd') $Root --check
$encodingCode = $LASTEXITCODE
Exit-IfInterrupted '文字コードと改行の検査'
if ($encodingCode -ne 0) { $failed += '文字コードと改行' }

Write-Host ''
Write-Host '=== すべてのテスト ===' -ForegroundColor Cyan

# 所要時間を記録する (次の回の見込みに使う)。書けなくても、試験の結果は変えない
$totalSec = [math]::Round($RunWatch.Elapsed.TotalSeconds, 1)
$record = [ordered]@{ finished = (Get-Date).ToString('yyyy-MM-dd HH:mm'); host = (Get-RecordHostName); commit = $HeadCommit; ok = ($failed.Count -eq 0); failed = @($failed); totalSec = $totalSec; online = [bool]$Online; startupMs = @($StartupMs); timeFactor = $TimeFactor; suites = $Times }
try {
	[System.IO.File]::WriteAllText($TimesFile, ($record | ConvertTo-Json), $Utf8NoBom)
	Remove-Item -LiteralPath $ProgressFile -ErrorAction SilentlyContinue
} catch {
	Write-Host ('所要時間を記録できませんでした: ' + $_.Exception.Message) -ForegroundColor Yellow
}
try {
	Add-FailureRecord $FailuresFile $record.finished $HeadCommit $failed
} catch {
	Write-Host ('失敗した回を記録できませんでした: ' + $_.Exception.Message) -ForegroundColor Yellow
}
Write-Host ('  所要時間: ' + [math]::Floor($totalSec / 60) + ' 分 ' + [math]::Round($totalSec % 60) + ' 秒 (' + $Started.ToString('HH:mm') + ' 〜 ' + (Get-Date).ToString('HH:mm') + ')') -ForegroundColor Cyan

if ($failed.Count -eq 0) {
	Write-Host ('  ' + $Suites.Count + ' 本すべて成功 ＋ 文字コードと改行は規約どおり') -ForegroundColor Green
	exit 0
} else {
	Write-Host ('  失敗: ' + ($failed -join ' / ')) -ForegroundColor Red
	exit 1
}

} finally { Stop-LoadRecorder $LoadRecorder }
