<#
	起動の時間から、試験の上限と待ちを延ばす倍率を決める部品。ドットで取り込む (i261226-01 の決定 341-A)。

	PC が遅いと、道具は正しくても、試験が時間の上限だけで落ちる。遅さは、プロセスを 1 本起動するごとの待ちに出る。
	揺れるので、1 回では決めない。組ごとの中央値で外れ値を消し、いちばん遅い組を使って、たまたま空いた組を避ける。
	測るのは始めだけで、途中から遅くなった分は拾わない。
	試験は run-startup-factor-tests.ts。
#>

# cmd /c exit を $Count 回ずつ $Rounds 組起動し、組ごとの中央値 (ミリ秒) を返す。
# $BudgetSec を過ぎたら、そこまでの分で終える (1 回の起動が固まったときは、その 1 回が終わるまで待つ)
function Measure-StartupMs([int]$Rounds = 3, [int]$Count = 10, [double]$BudgetSec = 30) {
	$total = [System.Diagnostics.Stopwatch]::StartNew()
	for ($round = 0; $round -lt $Rounds; $round++) {
		if ($round -gt 0 -and $total.Elapsed.TotalSeconds -ge $BudgetSec) { return }
		$values = @()
		for ($i = 0; $i -lt $Count; $i++) {
			$one = [System.Diagnostics.Stopwatch]::StartNew()
			& $env:ComSpec /c exit
			$values += $one.Elapsed.TotalMilliseconds
			if ($total.Elapsed.TotalSeconds -ge $BudgetSec) { break }
		}
		$sorted = @($values | Sort-Object)
		$half = [int][math]::Floor($sorted.Count / 2)
		$median = if ($sorted.Count % 2 -eq 1) { $sorted[$half] } else { ($sorted[$half - 1] + $sorted[$half]) / 2 }
		[math]::Round($median, 1)
	}
}

# 倍率 = いちばん遅い組 ÷ 30 ms (今の上限を決めた速い PC の値)。0.1 刻みで切り上げ、1 以上 4 以下。測れていなければ 1。
# 4 で止めるのは、固まった試験を待つ時間が延びすぎないようにするため
function Get-TimeFactor([double[]]$Medians) {
	if ($null -eq $Medians -or $Medians.Count -eq 0) { return 1.0 }
	$slowest = ($Medians | Measure-Object -Maximum).Maximum
	# 先に丸めて、割り算の端数で 1 刻み増えるのを防ぐ
	$factor = [math]::Ceiling([math]::Round($slowest / 30 * 10, 6)) / 10
	return [math]::Min(4.0, [math]::Max(1.0, $factor))
}
