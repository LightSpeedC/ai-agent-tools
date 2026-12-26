<#
	試験の間の PC の負荷の記録 (load-recorder.ps1) を始める ・ 止める部品。ドットで取り込む。

	夜の全件がときどき遅くなる原因を調べるため (i261221-01 の決定 337-A)。
	記録に失敗しても、試験は止めず、結果も変えない。
	試験は run-load-recorder-tests.ts。
#>

# この PC の名前。run-with-log.ps1 と同じ取り方
function Get-RecordHostName {
	try { return [System.Net.Dns]::GetHostName() } catch { return [Environment]::MachineName }
}

<#
	記録を裏で始める。返すのは Process と File。始められなければ $null を返す。

	-NoNewWindow や出力の振り向けは付けない。付けると、記録のプロセスが呼び出し元の出力のパイプを引き継ぎ、
	run-with-log.ps1 の読みが閉じなくなる。
	$ParentId は、終わりを見張る相手。このプロセスが居なくなったら、記録も自分で終わる。
#>
function Start-LoadRecorder([string]$LogDir, [string]$ProgressFile, [int]$IntervalSec = 15, [int]$KeepDays = 30, [int]$ParentId = $PID) {
	try {
		New-Item -ItemType Directory -Force -Path $LogDir -ErrorAction Stop | Out-Null
		# 古い記録を消せなくても、記録は始める
		try {
			$limit = (Get-Date).AddDays(-$KeepDays)
			Get-ChildItem -LiteralPath $LogDir -Filter 'load_*.jsonl' -File | Where-Object { $_.LastWriteTime -lt $limit } | ForEach-Object {
				Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
			}
		} catch { }
		# load_<日時>_<ホスト名>_<番号>.jsonl。複数の PC で流すのでホスト名を、同時に 2 つ流れても分かれるよう番号を付ける
		$file = Join-Path $LogDir ('load_' + (Get-Date).ToString('yyyy-MM-dd_HHmmss') + '_' + (Get-RecordHostName) + '_' + $PID + '.jsonl')
		$recorder = Join-Path $PSScriptRoot 'load-recorder.ps1'
		$argLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $recorder + '" -OutFile "' + $file + '" -ProgressFile "' + $ProgressFile + '" -ParentId ' + $ParentId + ' -IntervalSec ' + $IntervalSec
		$p = Start-Process -FilePath 'powershell' -ArgumentList $argLine -WindowStyle Hidden -PassThru -ErrorAction Stop
		$null = $p.Handle
		return @{ Process = $p; File = $file }
	} catch {
		Write-Host ('負荷の記録を始められません (試験は続けます): ' + $_.Exception.Message) -ForegroundColor Yellow
		return $null
	}
}

# 記録を止める。受け取ったプロセスだけを止める。何度呼んでも、失敗しても、例外を出さない
function Stop-LoadRecorder($recorder) {
	if ($null -eq $recorder) { return }
	try {
		if (-not $recorder.Process.HasExited) {
			$recorder.Process.Kill()
			$null = $recorder.Process.WaitForExit(5000)
		}
	} catch { }
	try {
		if (Test-Path -LiteralPath $recorder.File) { Write-Host ('  負荷の記録: ' + (Split-Path -Leaf $recorder.File)) -ForegroundColor DarkGray }
		else { Write-Host '⚠️ 負荷の記録が残っていません (試験の結果には関係しません)' -ForegroundColor Yellow }
	} catch { }
}
