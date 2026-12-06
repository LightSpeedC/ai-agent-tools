/** 名前が一致するプロセスの 3 区分 (決定 307-A ・ 308-A)。PID の一覧 */
export interface Listing {
	/** 自分のユーザ (SID が同じ)。止める対象 */
	mine: number[];
	/** 別のユーザ。止めない ・ 残りに数えない */
	others: number[];
	/** 開けない分 (トークンも開けず、自分と同じセッションにいる)。止められない残り */
	unopenable: number[];
}

/** 止める部分を差し替えられるようにした部品 (試験用)。本物は deps.ts */
export interface Deps {
	/** 名前が一致するプロセスを、3 区分に分けた一覧 (呼ぶたびに表を取り直す) */
	list(name: string): Listing;
	/** 窓を閉じる要求 (WM_CLOSE) を送る。要求を送れた窓の数を返す (0 なら、窓を持たない) */
	requestClose(pids: number[], name: string): number;
	/** 強制終了する (成否は見ない。集め直しで判断する) */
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
	/** 確かめのあとに、自分のユーザで残っている PID (新しい PID を含む) */
	remaining: number[];
	/** 別のユーザの分の数 (止めない) */
	others: number;
	/** 開けない分の PID (止められない残り。終了コード 5 になる) */
	unopenable: number[];
	/** 確かめの間に新しく起動された PID (集めた分に無かったもの) */
	newPids: number[];
}

/**
 * 1 つの exe 名について、止める。
 *
 * 1. 3 区分の一覧を集める。別のユーザの分は数だけ報告し、開けない分は PID を報告する (どちらも止めない)
 * 2. 自分の分の PID 全部に、窓を閉じる要求を送る。送れた窓が 1 枚以上あれば、最大 graceMs 待つ (305-A: 0 枚なら待たない)。
 *    切り上げは「集めた PID が全部消えたら」(待ちの間に新しく起動されたものがあっても、切り上げが止まらない)
 * 3. 残っているものを強制終了する (止めるときのハンドルで、SID とイメージ名を確かめ直す。deps 側)
 * 4. 自分の分が 0 個になったことを、最大 verifyMs 確かめる。残りがあれば remaining に入れ、集めた分に無い PID は newPids に分ける
 *
 * 待ちは sleep の積算で数える (時計を見ない。試験で差し替えても決まった回数で終わる)
 */
export async function prepare(name: string, deps: Deps, opts: Options): Promise<Result> {
	const graceMs = opts.graceMs ?? 3000;
	const verifyMs = opts.verifyMs ?? 5000;
	const stepMs = opts.stepMs ?? 500;

	const first = deps.list(name);
	const found = first.mine;
	const others = first.others.length;

	if (opts.dryRun || found.length === 0) {
		return { name, found, stopped: [], remaining: [], others, unopenable: first.unopenable, newPids: [] };
	}

	const windows = deps.requestClose(found, name);

	if (windows > 0) {
		let waited = 0;
		for (;;) {
			const cur = deps.list(name).mine;
			if (found.every((p) => !cur.includes(p))) { break; }
			if (waited >= graceMs) { break; }
			await deps.sleep(stepMs);
			waited += stepMs;
		}
	}

	const still = deps.list(name).mine.filter((p) => found.includes(p));
	if (still.length > 0) { deps.forceKill(still, name); }

	let verified = 0;
	let cur = deps.list(name);
	while (cur.mine.length > 0 && verified < verifyMs) {
		await deps.sleep(stepMs);
		verified += stepMs;
		cur = deps.list(name);
	}

	const remaining = cur.mine;
	return {
		name,
		found,
		stopped: found.filter((p) => !remaining.includes(p)),
		remaining,
		others,
		unopenable: cur.unopenable,
		newPids: remaining.filter((p) => !found.includes(p)),
	};
}
