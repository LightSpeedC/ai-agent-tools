/*
	送り先へ接続できなかったときの案内 (i270102-02)。
	差し替え先 (ローカル) はプロキシを通さないので、プロキシは案内しない。
	GitHub への経路は、外へ送らずに試験できるように、文を作る所を分けてある
*/
export function unreachableGuide(overridden: boolean): string[] {
	if (overridden) {
		return ['送り先 (環境変数 CHECK_MARKDOWN_ENDPOINT) の受け口に接続できません。受け口が動いているかを確かめてください。'];
	}
	return [
		'接続できないものがあります。ネットワークと、プロキシの設定を確かめてください。',
		'プロキシが要る環境では、環境変数 HTTPS_PROXY を入れます。node で動かすときは NODE_USE_ENV_PROXY=1 も要ります。',
	];
}
