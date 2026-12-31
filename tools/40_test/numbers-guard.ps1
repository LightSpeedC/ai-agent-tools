<#
	試験の前後で、本物の番号の予約の置き場を比べる部品 (i261227-01 の決定 371-A)。suite-runner.ps1 が取り込む。

	増えた予約が、このリポジトリの tmp/ から書かれたものなら、その試験を不合格にする。
	ほかのセッションも番号を取るので、ほかの場所からの分は表示だけにする。
	件数でなく名前で比べる (別のセッションが古い予約を消すと、件数では打ち消し合う)。
	名前だけを並べ、中身を読むのは増えた分だけ。部品の中の失敗は、ここで受けて警告にする (残りの試験を止めない)。
#>

# 本物の置き場。窓に指定があれば、その窓の道具はそこを使うので、そこを見る。ホームが分からなければ空 (比べない)
function Get-NumbersTop {
	if ($env:AI_AGENT_TOOLS_NUMBERS_DIR) { return $env:AI_AGENT_TOOLS_NUMBERS_DIR }
	if (-not $env:USERPROFILE) { return '' }
	return (Join-Path $env:USERPROFILE '.ai-agent-tools/numbers')
}

# キー ・ キー/ids/番号 ・ キー/choices/番号 ・ キー/ranges/範囲 の一覧。置き場が無ければ空、取れなければ $null (比べない)
function Get-NumbersSnapshot([string]$top) {
	if ($top -eq '') { return $null }
	$set = New-Object 'System.Collections.Generic.HashSet[string]'
	try {
		if ([System.IO.Directory]::Exists($top)) {
			foreach ($key in [System.IO.Directory]::GetDirectories($top)) {
				$null = $set.Add($key)
				foreach ($kind in 'ids', 'choices', 'ranges') {
					$dir = [System.IO.Path]::Combine($key, $kind)
					if ([System.IO.Directory]::Exists($dir)) { foreach ($d in [System.IO.Directory]::GetDirectories($dir)) { $null = $set.Add($d) } }
				}
			}
		}
	} catch {
		Write-Host ('⚠️ 本物の番号の置き場の一覧を取れませんでした (この試験は比べません): ' + $_.Exception.Message) -ForegroundColor Yellow
		return $null
	}
	return , $set
}

# subst のドライブ (W: 等) を実体に、区切りと大小をそろえ、末尾に区切りを付ける (tmp2 を tmp とみなさないため)
$script:SubstMap = $null
function Get-ComparablePath([string]$path) {
	if ($null -eq $script:SubstMap) {
		$script:SubstMap = @{}
		try { foreach ($line in @(& subst.exe)) { if ($line -match '^([A-Za-z]:)\\: => (.+)$') { $script:SubstMap[$Matches[1].ToLowerInvariant()] = $Matches[2].TrimEnd('\') } } } catch { }
	}
	$p = $path.Replace('/', '\').ToLowerInvariant()
	if ($p.Length -ge 2 -and $script:SubstMap.ContainsKey($p.Substring(0, 2))) { $p = $script:SubstMap[$p.Substring(0, 2)].ToLowerInvariant() + $p.Substring(2) }
	return $p.TrimEnd('\') + '\'
}

# info.json ・ key.json を読む。書きかけのことがあるので、読めなければ少し待って読み直す。だめなら $null
function Read-NumbersJson([string]$file) {
	foreach ($try in 1..3) {
		try { return ([System.IO.File]::ReadAllText($file, (New-Object System.Text.UTF8Encoding $false)) | ConvertFrom-Json) } catch { Start-Sleep -Milliseconds 100 }
	}
	return $null
}

# 予約した時刻が、試験の始まりより前か。時刻が無い ・ 読めないときは $false (今の回の分とみなす)
function Test-ReservedBefore($reserved, [datetime]$since) {
	if (-not $reserved) { return $false }
	try {
		$at = if ($reserved -is [datetime]) { $reserved } else { [datetime]::Parse([string]$reserved, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind) }
		return ($at.ToUniversalTime() -lt $since.ToUniversalTime().AddSeconds(-2))
	} catch { return $false }
}

# 前の一覧から増えた分を表示し、このリポジトリの tmp/ から書かれたものがあれば $true
function Test-NumbersWritten([string]$top, $before, [string]$label, [datetime]$since) {
	if ($null -eq $before) { return $false }
	$written = $false
	try {
		$after = Get-NumbersSnapshot $top
		if ($null -eq $after) { return $false }
		$own = Get-ComparablePath (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'tmp')
		foreach ($dir in $after) {
			if ($before.Contains($dir)) { continue }
			$isKey = (Split-Path -Parent $dir) -eq $top.Replace('/', '\').TrimEnd('\')
			# 中に予約が増えていれば、キーのフォルダでなく予約の側で見る
			if ($isKey -and @($after | Where-Object { $_.StartsWith($dir + '\', [System.StringComparison]::Ordinal) }).Count -gt 0) { continue }
			$name = $dir.Substring($top.TrimEnd('\', '/').Length).TrimStart('\')
			$json = Read-NumbersJson (Join-Path $dir $(if ($isKey) { 'key.json' } else { 'info.json' }))
			$places = @($json.from, $json.root | Where-Object { $_ })
			if ($places.Count -eq 0) {
				Write-Host ('⚠️ ' + $label + ': この試験の間に、本物の番号の置き場に、場所の分からない予約が増えました: ' + $name) -ForegroundColor Yellow
			}
			elseif (Test-ReservedBefore $json.reserved $since) {
				# キーの名前を付け直すと、前からある予約が、増えたように見える
				Write-Host ('  （本物の番号の置き場の名前が変わり、前からの予約が見えました: ' + $name + '）') -ForegroundColor DarkGray
			}
			elseif (@($places | Where-Object { (Get-ComparablePath $_).StartsWith($own, [System.StringComparison]::Ordinal) }).Count -gt 0) {
				$written = $true
				Write-Host ('❌ ' + $label + ': この試験の間に、本物の番号の置き場に、tmp/ から書かれました: ' + $name + ' (' + ($places -join ' ・ ') + ' ・ ' + $json.reserved + ')') -ForegroundColor Red
			}
			else {
				Write-Host ('  （本物の番号の置き場に、ほかの場所から予約が増えました: ' + $name + ' ・ ' + ($places -join ' ・ ') + '）') -ForegroundColor DarkGray
			}
		}
	} catch {
		Write-Host ('⚠️ ' + $label + ': 本物の番号の置き場を比べられませんでした: ' + $_.Exception.Message) -ForegroundColor Yellow
	}
	return $written
}
