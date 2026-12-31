<#
	「試験中」の印を付ける ・ 元へ戻す (i261227-01 の決定 370-A)。ドットで取り込む。

	印があり、置き場の指定が無いとき、本物の置き場に書く道具は、何も書かずに止まる。
	受け継いだ置き場の指定は消す (窓に残っていると、渡し忘れても「指定がある」と見えるため)。
	$env: は窓の全体に効くので、使う側は finally で必ず元へ戻す。

	ts の側は test-mark.ts。変数の一覧が同じかは run-test-place-tests.ts が見る。
#>
# $null を [Environment]::SetEnvironmentVariable へ渡さない。PowerShell が空文字に変え、pwsh 7 では空の値が残る。
# 空の値は「指定がある」と読まれ、後の本物の作業の置き場が変わる
function Set-MarkVariable([string]$name, $value) {
	if ($null -eq $value) { Remove-Item -LiteralPath ('Env:' + $name) -ErrorAction SilentlyContinue }
	else { [Environment]::SetEnvironmentVariable($name, [string]$value) }
}

function Set-TestMark {
	$saved = @{}
	foreach ($name in 'AI_AGENT_TOOLS_TESTING', 'AI_AGENT_TOOLS_NUMBERS_DIR', 'ISSUE_TEST_TODAY', 'CC_REGISTER_TEST_CLAUDE_JSON', 'AG_TRUSTED_TEST_FILE', 'UI_LOCK_DIR', 'UI_LOCK_NAME', 'AGENT_LAUNCH_TEST_ROOT', 'AI_AGENT_TOOLS_RECOVER_DIR') {
		$saved[$name] = [Environment]::GetEnvironmentVariable($name)
		Set-MarkVariable $name $null
	}
	$env:AI_AGENT_TOOLS_TESTING = '1'
	return $saved
}

function Restore-TestMark($saved) {
	foreach ($name in @($saved.Keys)) { Set-MarkVariable $name $saved[$name] }
}
