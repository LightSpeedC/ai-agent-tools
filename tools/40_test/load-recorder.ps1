<#
	試験の間の PC の負荷を、一定の間隔で 1 行ずつ JSON で残す (i261221-01 の決定 337-A)。
	load-recorder-start.ps1 の Start-LoadRecorder が裏で起動する。

	始めの行 (kind = start): ホスト名 ・ 見張る相手の番号と優先度 ・ コアの数
	続く行 (kind = sample):
		at ・ host       日時 ・ ホスト名
		current         いま流している試験 (進み具合のファイルから。別の回のものなら null)
		gapSec          前の行からの実際の秒数。間隔より大きく開いたら、PC が止まっていたか、記録も待たされた
		sampleSec       値を取るのにかかった秒数
		cpu ・ cpuPerf   CPU の使用率 % ・ 動作速度 (定格を 100 とした %)
		memFreeMB ・ commitPct ・ pagesPerSec   空きメモリ ・ 確保済みの割合 ・ ページの読み書き
		diskQueue ・ diskIdle ・ diskMBps        ディスクの待ちの数 ・ 空き時間の % ・ 読み書きの量
		ac              電源につないでいるか
		testCpu ・ selfCpu ・ otherCpu
		                試験の子孫 ・ 一括実行の親とこの記録 ・ それ以外 の CPU (前の行からの平均。1 コアで 100)
		top             CPU を多く使った上位 5 つ (test = 試験の子孫か)

	間に始まって終わった短いプロセスは、どれにも入らない。
	otherCpu には、値を取らせる相手の WmiPrvSE と、子孫としてたどれない試験の負荷 (別の所で動くブラウザ等) も入る。
	取れない値は null にして続ける。書けない行は捨てる。
	見張る相手が居なくなるか、MaxHours を過ぎたら終わる。MaxHours は、夜のタスクの上限 (6 時間) に、
	上限で親が止まった後も本体が流し終える 1 本 (最長 1 時間) を足した長さより長くする (決定 341-A ・ 362-C)。
#>
[CmdletBinding()]
param(
	[Parameter(Mandatory = $true)][string]$OutFile,
	[string]$ProgressFile = '',
	[Parameter(Mandatory = $true)][int]$ParentId,
	[int]$IntervalSec = 15,
	[int]$MaxHours = 8
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'load-recorder-start.ps1')
$utf8 = New-Object System.Text.UTF8Encoding($false)
$hostLabel = Get-RecordHostName

# 番号の使い回しを拾わないよう、始めにハンドルをつかむ。もう居なければ終わる
try {
	$watched = Get-Process -Id $ParentId
	$null = $watched.Handle
} catch { exit 0 }

function Add-Row($row) {
	try { [System.IO.File]::AppendAllText($OutFile, ($row | ConvertTo-Json -Compress -Depth 4) + "`n", $utf8) } catch { }
}

function Get-One([string]$class, [string]$filter) {
	try {
		if ($filter -ne '') { return Get-CimInstance $class -Filter $filter -OperationTimeoutSec 10 | Select-Object -First 1 }
		return Get-CimInstance $class -OperationTimeoutSec 10 | Select-Object -First 1
	} catch { return $null }
}

# 書く側を邪魔しない開き方で読む。ReadAllText は、読んでいる間の書き込みを失敗させる
function Read-Current {
	try {
		$share = [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete
		$stream = New-Object System.IO.FileStream($ProgressFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, $share)
		try { $text = (New-Object System.IO.StreamReader($stream, $utf8)).ReadToEnd() } finally { $stream.Dispose() }
		$data = $text | ConvertFrom-Json
		if ([int]$data.pid -eq $ParentId) { return [string]$data.current }
	} catch { }
	return $null
}

# 番号と作られた時刻の組で、同じプロセスかを見分ける
function Get-Snapshot {
	$map = @{}
	foreach ($p in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, KernelModeTime, UserModeTime -OperationTimeoutSec 10) {
		if ($p.ProcessId -eq 0) { continue }
		$ticks = if ($null -ne $p.CreationDate) { $p.CreationDate.Ticks } else { 0 }
		$map[[int]$p.ProcessId] = @{ Parent = [int]$p.ParentProcessId; Name = [string]$p.Name; Born = $ticks; Time = [double]$p.KernelModeTime + [double]$p.UserModeTime }
	}
	return $map
}

# 試験の子孫を足していく。途中の親が先に終わっても見失わないよう、一度見つけた子孫を覚える
$descendants = @{}
function Update-Descendants($map) {
	foreach ($id in @($descendants.Keys)) {
		if (-not $map.ContainsKey($id) -or $map[$id].Born -ne $descendants[$id]) { $descendants.Remove($id) }
	}
	do {
		$added = 0
		foreach ($id in $map.Keys) {
			if ($id -eq $PID -or $id -eq $ParentId -or $descendants.ContainsKey($id)) { continue }
			$parentOf = $map[$id].Parent
			if (($parentOf -eq $ParentId -or $descendants.ContainsKey($parentOf)) -and $map.ContainsKey($parentOf) -and $map[$parentOf].Born -le $map[$id].Born) {
				$descendants[$id] = $map[$id].Born
				$added++
			}
		}
	} while ($added -gt 0)
}

$priority = try { [string]$watched.PriorityClass } catch { $null }
Add-Row ([ordered]@{ kind = 'start'; at = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'); host = $hostLabel; parentPid = $ParentId; recorderPid = $PID; priority = $priority; cores = [Environment]::ProcessorCount; intervalSec = $IntervalSec })

try { Add-Type -AssemblyName System.Windows.Forms } catch { }
$previousMap = $null
try { $previousMap = Get-Snapshot; Update-Descendants $previousMap } catch { }
$life = [System.Diagnostics.Stopwatch]::StartNew()
$gap = [System.Diagnostics.Stopwatch]::StartNew()

while ($life.Elapsed.TotalHours -lt $MaxHours) {
	if ($watched.WaitForExit($IntervalSec * 1000)) { break }
	$cost = [System.Diagnostics.Stopwatch]::StartNew()

	$testCpu = $null; $selfCpu = $null; $otherCpu = $null; $top = @()
	$gapSec = $gap.Elapsed.TotalSeconds
	$gap.Restart()
	$map = $null
	try {
		$map = Get-Snapshot
		Update-Descendants $map
		if ($null -ne $previousMap) {
			$used = foreach ($id in $map.Keys) {
				$now = $map[$id]
				$old = $previousMap[$id]
				# 間に始まったものは、始まってからの分を数える
				$base = if ($null -ne $old -and $old.Born -eq $now.Born) { $old.Time } else { 0 }
				$percent = ($now.Time - $base) / ($gapSec * 1e7) * 100
				if ($percent -gt 0) { New-Object psobject -Property @{ name = $now.Name; pid = $id; cpu = [math]::Round($percent, 1); test = $descendants.ContainsKey($id) } }
			}
			$testCpu = 0.0; $selfCpu = 0.0; $otherCpu = 0.0
			foreach ($u in $used) {
				if ($u.test) { $testCpu += $u.cpu }
				elseif ($u.pid -eq $PID -or $u.pid -eq $ParentId) { $selfCpu += $u.cpu }
				else { $otherCpu += $u.cpu }
			}
			$testCpu = [math]::Round($testCpu, 1); $selfCpu = [math]::Round($selfCpu, 1); $otherCpu = [math]::Round($otherCpu, 1)
			$top = @($used | Sort-Object cpu -Descending | Select-Object -First 5)
		}
	} catch { $testCpu = $null; $selfCpu = $null; $otherCpu = $null; $top = @() }
	$previousMap = $map

	$cpu = Get-One 'Win32_PerfFormattedData_Counters_ProcessorInformation' "Name='_Total'"
	$mem = Get-One 'Win32_PerfFormattedData_PerfOS_Memory' ''
	$disk = Get-One 'Win32_PerfFormattedData_PerfDisk_PhysicalDisk' "Name='_Total'"
	$ac = $null
	try { $ac = ([string][System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus) -eq 'Online' } catch { }

	Add-Row ([ordered]@{
		kind = 'sample'
		at = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
		host = $hostLabel
		current = Read-Current
		gapSec = [math]::Round($gapSec, 1)
		sampleSec = [math]::Round($cost.Elapsed.TotalSeconds, 1)
		cpu = if ($cpu) { $cpu.PercentProcessorTime } else { $null }
		cpuPerf = if ($cpu) { $cpu.PercentProcessorPerformance } else { $null }
		memFreeMB = if ($mem) { $mem.AvailableMBytes } else { $null }
		commitPct = if ($mem) { $mem.PercentCommittedBytesInUse } else { $null }
		pagesPerSec = if ($mem) { $mem.PagesPersec } else { $null }
		diskQueue = if ($disk) { $disk.CurrentDiskQueueLength } else { $null }
		diskIdle = if ($disk) { $disk.PercentIdleTime } else { $null }
		diskMBps = if ($disk) { [math]::Round($disk.DiskBytesPersec / 1MB, 1) } else { $null }
		ac = $ac
		testCpu = $testCpu
		selfCpu = $selfCpu
		otherCpu = $otherCpu
		top = $top
	})
}
exit 0
