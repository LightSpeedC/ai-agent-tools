/*
	試験の後始末で、フォルダを再試行つきで消す部品 (課題 i261119-01)。

	fs.rmSync の maxRetries ・ retryDelay は、node では効くが、bun では効かない (握られたフォルダで、1 ms で EBUSY になる。2026-12-05 に実測)。
	そのため、自前で、数回の try/catch と待ちの輪にする。bun ・ node で同じ動きになる。
	握られている間 (ウイルス対策 ・ 子の作業フォルダ ・ 終わりかけの子) は EBUSY ・ EPERM ・ ENOTEMPTY で落ちるので、待って、もう一度消す。
	待ちは、1 回 waitMs (既定 500 ms) を tries 回 (既定 20) まで。合計の待ちは最大 (tries - 1) × waitMs = 約 9.5 秒。
	それでも消せなければ、最後のエラーを (「n 回試して消せなかった」を message に足して) 投げる。ほかのエラー (権限の誤りなど) は、待たずに投げる。
	EMFILE ・ ENFILE (開いているファイルが多すぎる) は、待つ対象に入れない: 待っても自分の側の資源が戻らず、握っている相手の解放を待つ形ではないため。
*/
import fs from 'node:fs';

const Retryable = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

/** 同期で ms だけ待つ (bun ・ node とも動く。CPU は使わない) */
function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function removeDirRetry(dir: string, tries = 20, waitMs = 500): void {
	for (let i = 1; ; i++) {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
			return;
		} catch (e) {
			const code = (e as NodeJS.ErrnoException).code ?? '';
			if (!Retryable.has(code)) throw e;
			if (i >= tries) {
				const err = e as NodeJS.ErrnoException;
				err.message = `${err.message} (${tries} 回試して消せなかった。間の待ちは ${waitMs} ms)`;
				throw err;
			}
			sleepSync(waitMs);
		}
	}
}
