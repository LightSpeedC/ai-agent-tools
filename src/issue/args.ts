/** 引数の解析と、課題番号・--root の検査 */
import fs from 'node:fs';
import path from 'node:path';
import { findProjectRoot, hasItems } from './check.ts';
import { UsageError } from './ops.ts';

// ---- 引数 ----

/** repeated: 何度でも書ける、値を取る引数 (decide new の --option) */
export type Spec = { valued: string[]; flags: string[]; positionals: number; repeated?: string[] };
export type Options = { values: Map<string, string>; flags: Set<string>; positionals: string[]; repeated: Map<string, string[]> };

export function parseOptions(rest: string[], spec: Spec): Options {
	const values = new Map<string, string>();
	const flags = new Set<string>();
	const positionals: string[] = [];
	const repeated = new Map<string, string[]>();
	for (let i = 0; i < rest.length; i++) {
		const a = rest[i];
		if (spec.flags.includes(a)) {
			flags.add(a);
		} else if (spec.repeated?.includes(a)) {
			const value = rest[i + 1];
			if (value === undefined) throw new UsageError(`${a} に値を渡してください`);
			repeated.set(a, [...(repeated.get(a) ?? []), value]);
			i++;
		} else if (spec.valued.includes(a)) {
			const value = rest[i + 1];
			if (value === undefined) throw new UsageError(`${a} に値を渡してください`);
			values.set(a, value);
			i++;
		} else if (!a.startsWith('--') && positionals.length < spec.positionals) {
			positionals.push(a);
		} else {
			throw new UsageError('知らない引数: ' + a);
		}
	}
	return { values, flags, positionals, repeated };
}

/** --root で指したフォルダが存在すること。無ければ何も作らず失敗にする (置き場を作るのは、存在するフォルダへの issue init だけ。i261204-01) */
export function resolveExistingDir(rootArg: string): string {
	const resolved = path.resolve(rootArg);
	if (!fs.existsSync(resolved)) throw new UsageError('--root で指したフォルダが無い (何も作らない)');
	if (!fs.statSync(resolved).isDirectory()) throw new UsageError('--root で指したものはフォルダではない (何も変えない)');
	return resolved;
}

/** 既にある items/ を持つプロジェクトの root。--root があればそれ、無ければ作業フォルダから親をたどる */
export function existingRoot(o: Options): string {
	const rootArg = o.values.get('--root');
	if (rootArg !== undefined) {
		const resolved = path.resolve(rootArg);
		if (!hasItems(resolved)) throw new UsageError('--root で指したフォルダに、notes/40_issues/items/ が無い');
		return resolved;
	}
	const found = findProjectRoot(process.cwd());
	if (found === null) throw new UsageError('作業フォルダから親をたどっても、notes/40_issues/items/ を持つプロジェクトが見つからない (--root で指せる。始めるなら issue init)');
	return found;
}

export const IdPattern = /^i\d{6}-[0-9a-kLm-z]{2}$/;

export function requireId(o: Options, usage: string): string {
	const id = o.positionals[0];
	if (id === undefined) throw new UsageError(`id が要る (${usage})`);
	if (!IdPattern.test(id)) throw new UsageError(`id の形が違う: ${id} (例: i261103-01)`);
	return id;
}
