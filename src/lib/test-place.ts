/*
	「試験中」の印があるのに、置き場の指定が無いことを見つける (i261227-01 の決定 370-A)。

	試験が置き場を渡し忘れると、道具は本物の置き場 (ホームの下など) に書く。印 (AI_AGENT_TOOLS_TESTING=1) が
	あるときだけ、書く前に止められるようにする。印は tools/40_test/test-mark.ts ・ test-mark.ps1 ・ 一括実行が付ける。

	止め方 (終了コード) は道具ごとに違うので、ここは文を返すだけで、投げも終わりもしない。
	空の指定を「無い」とみなすのは、この判定だけ。印が無いときの置き場の選び方は、道具の側のまま変えない。
	ui-lock の Rust 版 (src/ui-lock-rs) には、同じ判定を書いてある。
	codex-trusted (bin/codex-trusted.ps1) は、置き場を差し替える変数が無いので、印があれば必ず止まる。
*/

/** 印があって、groups のどれかの組に 1 つも指定が無ければ、止める文を返す。無ければ null (止めない) */
export function missingTestPlace(...groups: string[][]): string | null {
	if (process.env.AI_AGENT_TOOLS_TESTING !== '1') return null;
	const lacking = groups.filter((names) => names.every((n) => (process.env[n] ?? '') === ''));
	if (lacking.length === 0) return null;
	return `試験中の印 (AI_AGENT_TOOLS_TESTING) があるのに、置き場の指定 (${lacking.map((names) => names.join(' か ')).join(' ・ ')}) が無い。本物の置き場に書かないよう止めた`;
}
