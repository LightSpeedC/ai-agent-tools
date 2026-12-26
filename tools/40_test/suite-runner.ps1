<#
	一括実行 (run-all-tests.ps1) が 1 本ごとに使う部品。ドットで取り込む。

	取り込む側に要るもの: $Invoke ・ $DefaultTimeoutSec ・ $Times ・ $failed ・ Write-Progress-File
	試験は run-suite-runner-tests.ts。
#>

# ホスト名の取り方 (Get-RecordHostName) と、負荷の記録の始めと終わり
. (Join-Path $PSScriptRoot 'load-recorder-start.ps1')

# 1 本を上限付きで走らせ、失敗なら一覧に足す。時間切れ（124）は ⏱️ を付ける。
# 起動そのものの失敗（exe が無い等）は終了エラーになる。囲まないと一括実行ごと止まり、
# 残りの試験が流れないので、その 1 本を失敗と記録して続ける（i261221-01 の決定 324-A）
function Invoke-Suite($suite, [string]$file, [string]$argLine, [string]$label) {
	$limit = if ($suite.ContainsKey('TimeoutSec')) { $suite.TimeoutSec } else { $DefaultTimeoutSec }
	Write-Progress-File $label
	$sw = [System.Diagnostics.Stopwatch]::StartNew()
	$startError = $null
	$code = 0
	try {
		& $Invoke -FilePath $file -ArgumentLine $argLine -TimeoutSec $limit -Name $label
		$code = $LASTEXITCODE
	} catch {
		$startError = $_.Exception.Message
		Write-Host ('❌ ' + $label + ': 実行できませんでした（次へ進みます）: ' + $startError) -ForegroundColor Red
	}
	$script:Times[$label] = [math]::Round($sw.Elapsed.TotalSeconds, 1)
	if ($null -ne $startError) { $script:failed += ($label + ' (実行できず)') }
	elseif ($code -eq 124) { $script:failed += ('⏱️ ' + $label) }
	elseif ($code -ne 0) { $script:failed += $label }
}

# 失敗した回を、1 行 1 件の JSON で足していく（i261119-01 の決定 329-A）。失敗が無い回は足さない。
# _run-all-times.json は回ごとに上書きし、ログは 30 日で消えるため、前の失敗を追えるように残す
function Add-FailureRecord([string]$file, [string]$finished, [string]$commit, [string[]]$names) {
	if ($null -eq $names -or $names.Count -eq 0) { return }
	# host: どの PC で流れた回かを残す（利用者の指示。i261221-01 の決定 337-A）
	$row = [ordered]@{ finished = $finished; host = (Get-RecordHostName); commit = $commit; failed = @($names) } | ConvertTo-Json -Compress
	[System.IO.File]::AppendAllText($file, $row + "`n", (New-Object System.Text.UTF8Encoding $false))
}
