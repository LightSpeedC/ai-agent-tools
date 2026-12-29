<#
	一括実行 (run-all-tests.ps1) が 1 本ごとに使う部品。ドットで取り込む。

	取り込む側に要るもの: $Invoke ・ $DefaultTimeoutSec ・ $Times ・ $failed ・ Write-Progress-File
	親を見張るとき (Watch-LogParent) は、$FailuresFile ・ $ProgressFile ・ $HeadCommit も要る
	上限を延ばすとき (決定 341-A) は、取り込んだ後に $TimeFactor へ倍率を入れる
	試験は run-suite-runner-tests.ts と run-interrupt-tests.ts。
#>

# ホスト名の取り方 (Get-RecordHostName) と、負荷の記録の始めと終わり
. (Join-Path $PSScriptRoot 'load-recorder-start.ps1')
# 起動の時間と倍率 (Measure-StartupMs ・ Get-TimeFactor)
. (Join-Path $PSScriptRoot 'startup-factor.ps1')
# 試験中の印 (Set-TestMark ・ Restore-TestMark) と、本物の番号の置き場の前後の比べ (i261227-01 の決定 370-A ・ 371-A)
. (Join-Path $PSScriptRoot 'test-mark.ps1')
. (Join-Path $PSScriptRoot 'numbers-guard.ps1')

# 1 本ごとの上限に掛ける倍率。決めるまでは 1 (今までの上限のまま)
$script:TimeFactor = 1.0

# 見張る親 (夜の全件のログを書くプロセス)。$null なら見張らない
$script:LogParent = $null

<#
	夜の全件の親を見張り始める (i261221-01 の決定 339-A)。

	電池に切り替わると、タスクスケジューラは親だけを止め、本体は残る。出力先が切れたまま続けると、
	試験が EPIPE で落ちて、道具の不具合に見える失敗が記録される。
	番号が無い (手で流す回) ・ 自分と同じ (記録なしで続けた回) なら、見張らない。
#>
function Watch-LogParent([string]$parentId) {
	if ($parentId -notmatch '^\d+$' -or [int]$parentId -eq $PID) { return }
	try { $script:LogParent = Get-Process -Id ([int]$parentId) -ErrorAction Stop } catch { $script:LogParent = 'gone'; return }
	# 番号の使い回しを拾わないよう、始めにハンドルをつかむ。つかめなければ、居る親を居ないと取り違えないよう、見張らない
	try { $null = $script:LogParent.Handle } catch { $script:LogParent = $null }
}

function Test-LogParentGone {
	if ($null -eq $script:LogParent) { return $false }
	if ($script:LogParent -is [string]) { return $true }
	return $script:LogParent.HasExited
}

# 親が居なければ、中断と記録して終わる。所要時間の記録は書かない (前の回の commit が残り、次の夜に流し直す)。
# exit なので、呼び出し元の finally (負荷の記録を止める) は走る
function Exit-IfInterrupted([string]$where) {
	if (-not (Test-LogParentGone)) { return }
	try {
		$row = [ordered]@{ finished = (Get-Date).ToString('yyyy-MM-dd HH:mm'); host = (Get-RecordHostName); commit = $HeadCommit; interrupted = $where; done = $script:Times.Count; timeFactor = $script:TimeFactor; failed = @($script:failed) } | ConvertTo-Json -Compress
		[System.IO.File]::AppendAllText($FailuresFile, $row + "`n", (New-Object System.Text.UTF8Encoding $false))
	} catch { }
	Remove-Item -LiteralPath $ProgressFile -ErrorAction SilentlyContinue
	exit 1
}

# 1 本を上限付きで走らせ、失敗なら一覧に足す。時間切れ（124）は ⏱️ を付ける。
# 起動そのものの失敗（exe が無い等）は終了エラーになる。囲まないと一括実行ごと止まり、
# 残りの試験が流れないので、その 1 本を失敗と記録して続ける（i261221-01 の決定 324-A）
function Invoke-Suite($suite, [string]$file, [string]$argLine, [string]$label) {
	Exit-IfInterrupted ($label + ' の前')
	$limit = if ($suite.ContainsKey('TimeoutSec')) { $suite.TimeoutSec } else { $DefaultTimeoutSec }
	$limit = [int][math]::Ceiling([math]::Round($limit * $script:TimeFactor, 6))
	Write-Progress-File $label
	# 所要時間に混ざらないよう、一覧は計る前と計った後に取る。見る置き場は、印を付けて指定を消す前に決める
	$numbersTop = Get-NumbersTop
	$numbersBefore = Get-NumbersSnapshot $numbersTop
	$numbersSince = Get-Date
	$sw = [System.Diagnostics.Stopwatch]::StartNew()
	$startError = $null
	$code = 0
	# 試験の中の待ちも同じ倍率で延ばせるよう、子に渡す。どう終わっても消し、窓に残さない
	$env:RUN_ALL_TESTS_TIME_FACTOR = [string]$script:TimeFactor
	$mark = Set-TestMark
	try {
		& $Invoke -FilePath $file -ArgumentLine $argLine -TimeoutSec $limit -Name $label
		$code = $LASTEXITCODE
	} catch {
		$startError = $_.Exception.Message
		Write-Host ('❌ ' + $label + ': 実行できませんでした（次へ進みます）: ' + $startError) -ForegroundColor Red
	} finally { $env:RUN_ALL_TESTS_TIME_FACTOR = $null; Restore-TestMark $mark }
	# 親が居なくなった間に流れていた 1 本は、出力先が切れて落ちることがあるので、結果に数えない
	Exit-IfInterrupted ($label + ' の途中')
	$script:Times[$label] = [math]::Round($sw.Elapsed.TotalSeconds, 1)
	if ($null -ne $startError) { $script:failed += ($label + ' (実行できず)') }
	elseif ($code -eq 124) { $script:failed += ('⏱️ ' + $label) }
	elseif ($code -ne 0) { $script:failed += $label }
	# 試験の失敗と重なったら、両方を足す
	if (Test-NumbersWritten $numbersTop $numbersBefore $label $numbersSince) { $script:failed += ($label + ' (本物の番号の置き場に書いた)') }
}

# 失敗した回を、1 行 1 件の JSON で足していく（i261119-01 の決定 329-A）。失敗が無い回は足さない。
# _run-all-times.json は回ごとに上書きし、ログは 30 日で消えるため、前の失敗を追えるように残す
function Add-FailureRecord([string]$file, [string]$finished, [string]$commit, [string[]]$names) {
	if ($null -eq $names -or $names.Count -eq 0) { return }
	# host: どの PC で流れた回かを残す（利用者の指示。i261221-01 の決定 337-A）
	$row = [ordered]@{ finished = $finished; host = (Get-RecordHostName); commit = $commit; timeFactor = $script:TimeFactor; failed = @($names) } | ConvertTo-Json -Compress
	[System.IO.File]::AppendAllText($file, $row + "`n", (New-Object System.Text.UTF8Encoding $false))
}
