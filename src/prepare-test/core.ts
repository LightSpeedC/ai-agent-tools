/** 止める部分を差し替えられるようにした部品 (試験用)。本物は deps.ts */
export interface Deps {
	/** 名前が一致する、全ユーザのプロセスの PID */
	listAll(name: string): number[];
	/** 名前が一致する、自分のユーザのプロセスの PID */
	listMine(name: string): number[];
	/** 窓を閉じる要求を送る (成否は見ない。成否は集め直しで判断する) */
	requestClose(pids: number[], name: string): void;
	/** 強制終了する (成否は見ない) */
	forceKill(pids: number[], name: string): void;
	sleep(ms: number): Promise<void>;
}

export interface Options {
	dryRun: boolean;
	/** 窓を閉じる要求のあとに、集めた PID が消えるのを待つ上限 (既定 3000) */
	graceMs?: number;
	/** 止めたあとに、名前で 0 個になるのを待つ上限 (既定 5000) */
	verifyMs?: number;
	/** 集め直す間隔 (既定 500) */
	stepMs?: number;
}

export interface Result {
	name: string;
	/** 自分のユーザで見つけた PID */
	found: number[];
	/** 止まった PID (集めた分のうち、確かめで消えていたもの) */
	stopped: number[];
	/** 確かめのあとに、名前で残っている PID (新しい PID を含む) */
	remaining: number[];
	/** 別のユーザの分の数 (止めない) */
	others: number;
	/** 確かめの間に新しく起動された PID (集めた分に無かったもの) */
	newPids: number[];
}

/**
 * 1 つの exe 名について、止める。
 *
 * 1. 絞らない一覧と、自分のユーザの一覧を集める。別のユーザの分は PID の集合の差で数え、止めない
 * 2. 集めた PID 全部に、まとめて窓を閉じる要求を送り、最大 graceMs 待つ。切り上げは「集めた PID が全部消えたら」
 *    (名前で 0 個かは見ない。待ちの間に新しく起動されたものがあっても、切り上げが止まらない)
 * 3. 残っているものを強制終了する。要求も強制終了も、成否は taskkill の終了コードで判断しない
 * 4. 名前で 0 個になったことを、最大 verifyMs 確かめる。残りがあれば remaining に入れ、集めた分に無い PID は newPids に分ける
 *
 * 待ちは sleep の積算で数える (時計を見ない。試験で差し替えても決まった回数で終わる)。
 * 上限は sleep の合計で、実時間はそれより長い (tasklist を 1 回呼ぶたびに、100〜300 ms ほど足される)。害は、遅いだけ
 */
export async function prepare(name: string, deps: Deps, opts: Options): Promise<Result> {
	const graceMs = opts.graceMs ?? 3000;
	const verifyMs = opts.verifyMs ?? 5000;
	const stepMs = opts.stepMs ?? 500;

	const all = deps.listAll(name);
	const found = deps.listMine(name);
	const others = all.filter((p) => !found.includes(p)).length;

	if (opts.dryRun || found.length === 0) {
		return { name, found, stopped: [], remaining: [], others, newPids: [] };
	}

	deps.requestClose(found, name);

	let waited = 0;
	for (;;) {
		const cur = deps.listMine(name);
		if (found.every((p) => !cur.includes(p))) { break; }
		if (waited >= graceMs) { break; }
		await deps.sleep(stepMs);
		waited += stepMs;
	}

	const still = deps.listMine(name).filter((p) => found.includes(p));
	if (still.length > 0) { deps.forceKill(still, name); }

	let verified = 0;
	let cur = deps.listMine(name);
	while (cur.length > 0 && verified < verifyMs) {
		await deps.sleep(stepMs);
		verified += stepMs;
		cur = deps.listMine(name);
	}

	const remaining = cur;
	return {
		name,
		found,
		stopped: found.filter((p) => !remaining.includes(p)),
		remaining,
		others,
		newPids: remaining.filter((p) => !found.includes(p)),
	};
}
