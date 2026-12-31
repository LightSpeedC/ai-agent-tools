/*
	issue を、子のプロセスを起こさずに、同じプロセスの中で呼ぶ部品 (i261226-01 の 362-A)。
	起動の時間が無くなる分だけ速い。確かめる中身は、子で起こしたときと同じ (run-issue-in-process-tests.ts が比べる)。

	issue は、--root が無ければ作業フォルダから親をたどる。試験の置き場 (tmp/ の下) から外れると、このリポジトリの本物の課題に
	書く (12/30 に起きた)。そのため、呼ぶ前に毎回、次の 3 つを確かめ、外れたら呼ばずに例外で止める:
		1. 作業フォルダが、試験の置き場の下にある (--root が正しくても見る)
		2. --root の先か、無ければ親をたどった先が、試験の置き場の下にある
		3. 試験中の印があり、番号の予約の置き場が試験の置き場の下を指す (指定が無ければ ISSUE_TEST_TODAY が要る。予約はプロジェクトの _numbers/ に入る)

	呼ぶ間だけ、作業フォルダ ・ 引数 ・ 環境変数 ・ 出力の口を替え、例外のときも元へ戻し、戻ったことを確かめる。
	予期しない例外と、途中の process.exit は、終了コードに読み替えずに例外にする (試験が落ちる)。

	次のものは、この部品で呼ばず、子で起こす: 同時に走らせるもの、作業フォルダが置き場の外のもの、親をたどると本物に当たるもの、
	起動そのもの (入口) を見るもの。
*/
import { MarkName } from './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';
import { runIssue } from '../../src/issue/run.ts';

export type Result = { code: number; out: string; err: string };
export type Env = Record<string, string | undefined>;

/** 実体のパス。まだ無いもの (無いフォルダを --root に渡す試験) は、在る親までを実体にする */
function realPath(p: string): string {
	const full = path.resolve(p);
	try {
		return fs.realpathSync.native(full);
	} catch {
		const parent = path.dirname(full);
		return parent === full ? full : path.join(realPath(parent), path.basename(full));
	}
}

function isInside(place: string, p: string, orSame: boolean): boolean {
	const rel = path.relative(realPath(place), realPath(p));
	if (rel === '') return orSame;
	return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/** 作業フォルダから親をたどって、課題の置き場を持つフォルダを探す。守りが本体の誤りに引きずられないよう、本体の関数を使わない */
function projectAbove(cwd: string): string | null {
	for (let dir = realPath(cwd); ; dir = path.dirname(dir)) {
		if (fs.existsSync(path.join(dir, 'notes', '40_issues', 'items'))) return dir;
		if (path.dirname(dir) === dir) return null;
	}
}

/** 呼んでよいかを確かめる。だめなら例外。place は、その試験の置き場 (絶対パス) */
export function assertInPlace(place: string, args: string[], cwd: string, env: Env): void {
	const stop = (why: string): never => { throw new Error('issue を呼ばずに止めた: ' + why + ' (引数: ' + args.join(' ') + ')'); };
	if (!isInside(place, cwd, true)) stop('作業フォルダが、試験の置き場の外にある');
	const roots = args.flatMap((a, i) => a === '--root' && args[i + 1] !== undefined ? [path.resolve(cwd, args[i + 1])] : []);
	if (roots.length > 0) {
		if (!roots.every((r) => isInside(place, r, false))) stop('--root の先が、試験の置き場の外にある');
	} else {
		const found = projectAbove(cwd);
		if (found === null || !isInside(place, found, false)) stop('--root が無く、親をたどった先が、試験の置き場の外にある');
	}
	if (env[MarkName] !== '1') stop('試験中の印が無い');
	const numbers = env.AI_AGENT_TOOLS_NUMBERS_DIR ?? '';
	if (numbers !== '') {
		if (!isInside(place, path.resolve(cwd, numbers), false)) stop('番号の予約の置き場が、試験の置き場の外にある');
	} else if ((env.ISSUE_TEST_TODAY ?? '') === '') {
		stop('番号の予約の置き場の指定が無い');
	}
}

/** process.env の中身を to と同じにする。Windows は名前の大小を区別しないので、消すかどうかは大小を無視して見る */
function setEnv(to: Env): void {
	const keep = new Set(Object.keys(to).filter((k) => to[k] !== undefined).map((k) => k.toUpperCase()));
	for (const k of Object.keys(process.env)) if (!keep.has(k.toUpperCase())) delete process.env[k];
	for (const [k, v] of Object.entries(to)) if (v !== undefined && process.env[k] !== v) process.env[k] = v;
}

const envText = (): string => JSON.stringify(Object.entries(process.env).sort(([a], [b]) => (a < b ? -1 : 1)));

/** 書く先を決める環境変数。印と、番号の予約の置き場を決めるもの */
const PlaceEnv = [MarkName, 'AI_AGENT_TOOLS_NUMBERS_DIR', 'ISSUE_TEST_TODAY'];

/**
 * 替えた後の実際の作業フォルダと環境変数が、渡したものと同じかを確かめる。違えば例外。
 * assertInPlace は渡された値だけを見る。替える処理が抜けると、守りを通ったまま、このリポジトリの直下で issue が動き、本物の課題に書く
 */
export function assertSwapped(cwd: string, env: Env): void {
	if (realPath(process.cwd()) !== realPath(cwd)) throw new Error('issue を呼ばずに止めた: 作業フォルダが、渡したものに替わっていない');
	const wrong = PlaceEnv.filter((k) => (process.env[k] ?? '') !== (env[k] ?? ''));
	if (wrong.length > 0) throw new Error('issue を呼ばずに止めた: 環境変数が、渡したものに替わっていない (' + wrong.join(' ・ ') + ')');
}

/** 口を替えて fn を流し、元へ戻す。試験が、わざと例外や process.exit を起こせるように分けてある */
export function withSwapped(args: string[], cwd: string, env: Env, fn: (args: string[]) => number): Result {
	let out = '';
	let err = '';
	let exitCalls = 0;
	const { argv, exit, exitCode } = process;
	const { log, error } = console;
	const outWrite = process.stdout.write;
	const errWrite = process.stderr.write;
	const cwdBefore = process.cwd();
	const envBefore: Env = { ...process.env };
	const envBeforeText = envText();
	const text = (chunk: unknown): string => (typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8'));
	let code: number;
	try {
		process.chdir(cwd);
		setEnv(env);
		process.argv = [argv[0], 'issue', ...args];
		process.exit = ((): never => { exitCalls++; throw new Error('process.exit が、同じプロセスの中で呼ばれた'); }) as typeof process.exit;
		console.log = (...a: unknown[]): void => { out += format(...a) + '\n'; };
		console.error = (...a: unknown[]): void => { err += format(...a) + '\n'; };
		process.stdout.write = ((chunk: unknown): boolean => { out += text(chunk); return true; }) as typeof process.stdout.write;
		process.stderr.write = ((chunk: unknown): boolean => { err += text(chunk); return true; }) as typeof process.stderr.write;
		assertSwapped(cwd, env);
		code = fn(args);
	} finally {
		process.stdout.write = outWrite;
		process.stderr.write = errWrite;
		console.log = log;
		console.error = error;
		process.exit = exit;
		process.argv = argv;
		setEnv(envBefore);
		process.chdir(cwdBefore);
	}
	// 途中の catch が例外を捕まえても、呼ばれたことは残る
	if (exitCalls > 0) throw new Error('process.exit が、同じプロセスの中で呼ばれた (途中で捕まえられていた)');
	if (process.cwd() !== cwdBefore || envText() !== envBeforeText || process.exitCode !== exitCode) throw new Error('issue を呼んだ後、作業フォルダ ・ 環境変数 ・ 終了コードが元へ戻っていない');
	return { code, out: out.trim(), err: err.trim() };
}

/** place を試験の置き場として、issue を同じプロセスで呼ぶ。返すものは、子で起こして trim したときと同じ */
export function issueInProcess(place: string, args: string[], cwd: string, env: Env): Result {
	assertInPlace(place, args, cwd, env);
	return withSwapped(args, cwd, env, runIssue);
}
