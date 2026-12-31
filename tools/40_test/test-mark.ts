/*
	「試験中」の印を付ける (i261227-01 の決定 370-A)。試験のファイルが、最初の import で読む。

	印 (AI_AGENT_TOOLS_TESTING=1) があり、置き場の指定が無いとき、本物の置き場に書く道具は、何も書かずに止まる。
	窓に置き場の指定が残っていると、渡し忘れても「指定がある」と見えるので、受け継いだ指定はここで消す。
	試験は、この後に自分で指定する。付け忘れは run-test-place-tests.ts が見つける。
	ほかの import より後ろに書くと、先に読まれた部品が、印の無い環境を写し取ることがある。
*/
export const MarkName = 'AI_AGENT_TOOLS_TESTING';
/** 本物の置き場の代わりを指す変数。ps1 の側は test-mark.ps1 に同じ一覧がある (同じかは試験が見る) */
export const PlaceNames = ['AI_AGENT_TOOLS_NUMBERS_DIR', 'ISSUE_TEST_TODAY', 'CC_REGISTER_TEST_CLAUDE_JSON', 'AG_TRUSTED_TEST_FILE', 'UI_LOCK_DIR', 'UI_LOCK_NAME', 'AGENT_LAUNCH_TEST_ROOT', 'AI_AGENT_TOOLS_RECOVER_DIR'];

process.env[MarkName] = '1';
for (const name of PlaceNames) delete process.env[name];
