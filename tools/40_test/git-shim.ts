/*
	git の代わりに置く当て木。safe-push の試験が、狙った 1 回の git だけを眠らせる ・ 失敗させるために使う (i261227-02)。

	node の実行ファイルを git.exe という名前で写して PATH の先頭に置き、NODE_OPTIONS の --import でこのファイルを読ませる。
	cmd や sh の当て木では、safe-push の spawn('git') (シェルなし) から見つからないため、実行ファイルの形にする。
	名前が git でない node (safe-push 本体を node で流すとき) では、何もしない。

	フックの中から git を呼ぶ試験には使わない (フックには当て木の git が先に見え、NODE_OPTIONS が無いので動かない)。

	GIT_SHIM_REAL   本物の git の場所
	GIT_SHIM_MATCH  狙う引数 (空白でつないだもの) の正規表現
	GIT_SHIM_NTH    当たったうちの何回目を狙うか (既定 1)
	GIT_SHIM_MODE   sleep (止められるまで眠る。最長 5 分) ・ fail (終了コード 128) ・ empty (何も出さずに 0)
	GIT_SHIM_LOG    当たった回を 1 行ずつ書くファイル
*/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

if (/^git(\.exe)?$/i.test(path.basename(process.execPath))) {
	const args = process.argv.slice(1);
	// node は、最初の引数をスクリプトの場所と読んで絶対パスに直す。git の副コマンドの名前へ戻す
	args[0] = path.basename(args[0] ?? '');
	const env = process.env;
	if (new RegExp(env.GIT_SHIM_MATCH ?? '$^').test(args.join(' '))) {
		const log = env.GIT_SHIM_LOG ?? '';
		fs.appendFileSync(log, args.join(' ') + '\n');
		const count = fs.readFileSync(log, 'utf8').trim().split('\n').length;
		if (count === Number(env.GIT_SHIM_NTH ?? '1')) {
			if (env.GIT_SHIM_MODE === 'sleep') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * 60 * 1000); }
			if (env.GIT_SHIM_MODE === 'empty') { process.exit(0); }
			process.stderr.write('fatal: 当て木が失敗させました\n');
			process.exit(128);
		}
	}
	const childEnv = { ...env };
	delete childEnv.NODE_OPTIONS;
	const r = spawnSync(env.GIT_SHIM_REAL ?? '', args, { stdio: 'inherit', env: childEnv, windowsHide: true });
	// 本物を起動できなかったときは、git の終了コード (1 ・ 128) と取り違えない値にする
	if (r.error != null) { process.stderr.write('当て木: 本物の git を起動できません: ' + r.error.message + '\n'); }
	process.exit(r.status ?? 127);
}
