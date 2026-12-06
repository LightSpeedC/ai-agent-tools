import type { Deps, Listing } from './core.ts';
import { baseName, loadNative, ownIdentity, ProcessQueryLimited, ProcessTerminate, Synchronize, type Identity, type Native } from './native.ts';
import { readProcessTable, type ProcEntry } from './proctable.ts';

function sameSid(a: Buffer, b: Buffer): boolean {
	return a.length === b.length && a.equals(b);
}

function readTable(n: Native): ProcEntry[] {
	return readProcessTable((buf, size) => {
		const ret = Buffer.alloc(4);
		const status = n.ntQuerySystemInformation(buf, size, ret);
		return { status, returned: ret.readUInt32LE(0) };
	}, (b) => n.addressOf(b));
}

/** OpenProcess の失敗のうち「もう終わったプロセス」(ERROR_INVALID_PARAMETER) */
const ErrorGone = 87;

/** 部品を作る。Native と自分の SID ・ セッション番号を渡す (試験では偽の Native を渡す) */
export function createDeps(n: Native, own: Identity): Deps {
	/** 開けなかった (トークンも読めなかった) PID の区分。自分と同じセッションなら、止められない残り。別のセッションなら、別のユーザとみなす */
	const unreadable = (session: number): 'others' | 'unopenable' => (session === own.sessionId ? 'unopenable' : 'others');

	return {
		list(name: string): Listing {
			const want = name.toLowerCase();
			const out: Listing = { mine: [], others: [], unopenable: [] };
			for (const e of readTable(n)) {
				if (e.name.toLowerCase() !== want) { continue; }
				const r = n.openProcess(ProcessQueryLimited, e.pid);
				if ('error' in r) {
					// 終わったプロセス (87) は数えない。閉じかけを「開けない分」にしない
					if (r.error === ErrorGone) { continue; }
					out[unreadable(e.sessionId)].push(e.pid);
					continue;
				}
				try {
					const token = n.openProcessToken(r.handle);
					const sid = token === null ? null : n.tokenUserSid(token);
					if (token !== null) { n.closeHandle(token); }
					if (sid === null) { out[unreadable(e.sessionId)].push(e.pid); continue; }
					(sameSid(sid, own.sid) ? out.mine : out.others).push(e.pid);
				} finally {
					n.closeHandle(r.handle);
				}
			}
			return out;
		},

		requestClose(pids: number[]): number {
			const set = new Set(pids);
			let sent = 0;
			let w: unknown = null;
			for (let i = 0; i < 100000; i++) {
				w = n.nextTopWindow(w);
				if (w === null) { break; }
				if (set.has(n.windowPid(w)) && n.postClose(w)) { sent++; }
			}
			return sent;
		},

		forceKill(pids: number[], name: string): void {
			const want = name.toLowerCase();
			for (const pid of pids) {
				// 止めるときのハンドル 1 本で、SID とイメージ名を確かめ直してから止める (PID の使い回しで、別のプロセスを止めない)
				const r = n.openProcess(ProcessTerminate | Synchronize | ProcessQueryLimited, pid);
				if ('error' in r) { continue; }
				try {
					const token = n.openProcessToken(r.handle);
					if (token === null) { continue; }
					const sid = n.tokenUserSid(token);
					n.closeHandle(token);
					if (sid === null || !sameSid(sid, own.sid)) { continue; }
					const image = n.imageBaseName(r.handle);
					if (image === null || baseName(image).toLowerCase() !== want) { continue; }
					if (n.terminate(r.handle)) { n.waitFor(r.handle, 3000); }
				} finally {
					n.closeHandle(r.handle);
				}
			}
		},

		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	};
}

let realNative: Native | null = null;

/** 試験用: realDeps で読み込んだ本物の Native で、表を 1 回読む */
export function readRealTable(): ProcEntry[] {
	if (realNative === null) { throw new Error('realDeps を先に呼ぶ'); }
	return readTable(realNative);
}

export interface RealOptions {
	arch?: string;
	loadNative?: () => Promise<Native>;
}

/**
 * 本物の部品。Win32 (bun:ffi / koffi) を読み込み、実行のたびに自己検査する。
 * - x64 以外は断る (構造体の位置は x64 だけ確かめている)
 * - 読み込みの失敗は、例外の code だけを出す (メッセージ本文はパスを含みうる)
 * - 自己検査: 自分の PID の項目のセッション番号が、自分のトークンから取った値と一致しなければ、位置がずれたとみなして止める
 */
export async function realDeps(opts: RealOptions = {}): Promise<Deps> {
	const arch = opts.arch ?? process.arch;
	if (arch !== 'x64') { throw new Error('x64 の Windows だけで動く (process.arch=' + arch + ')'); }
	let native: Native;
	try {
		native = await (opts.loadNative ?? loadNative)();
	} catch (e) {
		const code = (e as { code?: unknown }).code;
		throw new Error('Win32 を読み込めない (code: ' + (typeof code === 'string' ? code : '不明') + ')。bun で実行するか、プロジェクトで npm install を実行する (node では koffi が要る)');
	}
	const own = ownIdentity(native);
	const me = readTable(native).find((e) => e.pid === process.pid);
	if (me === undefined || me.sessionId !== own.sessionId) {
		throw new Error('プロセスの表の項目の位置が、この Windows と合わない (自己検査に失敗)。区分を推測せず止める');
	}
	realNative = native;
	return createDeps(native, own);
}
