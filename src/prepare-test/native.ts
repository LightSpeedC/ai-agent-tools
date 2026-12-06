/*
	Win32 の呼び出し (決定 304-C)。bun では bun:ffi、node では koffi で呼ぶ。
	このファイルだけが FFI を知る。上の層 (deps.ts) は Native の形だけを使うので、試験では偽の Native に差し替えられる。
*/

/** OpenProcess などが返すハンドル。bun では数 ・ koffi では外部ポインタ。中身は読まず、そのまま渡す */
export type Handle = unknown;

export type OpenResult = { handle: Handle } | { error: number };

export interface Native {
	/** バッファの先頭のアドレス。表の ImageName.Buffer (絶対アドレス) を、バッファ内の位置に直すのに使う */
	addressOf(buf: Buffer): bigint;
	/** NtQuerySystemInformation(SystemProcessInformation)。返った大きさ (ReturnLength) を ret の先頭 4 バイトに書く。NTSTATUS を符号つきで返す */
	ntQuerySystemInformation(buf: Buffer, size: number, ret: Buffer): number;
	/** OpenProcess。失敗したら、直後の GetLastError を error で返す (87 = 終わったプロセス ・ 5 = アクセス拒否) */
	openProcess(access: number, pid: number): OpenResult;
	closeHandle(h: Handle): void;
	currentProcess(): Handle;
	/** OpenProcessToken (TOKEN_QUERY)。開けなければ null */
	openProcessToken(process: Handle): Handle | null;
	/** TokenUser の SID (バイト列)。取れなければ null */
	tokenUserSid(token: Handle): Buffer | null;
	/** TokenSessionId。取れなければ null */
	tokenSessionId(token: Handle): number | null;
	/** QueryFullProcessImageNameW のベース名。取れなければ null */
	imageBaseName(process: Handle): string | null;
	terminate(process: Handle): boolean;
	/** WaitForSingleObject。戻り値 0 = 終了した */
	waitFor(process: Handle, ms: number): number;
	/** 最上位の窓を 1 つずつたどる (FindWindowExW)。prev が null なら最初。終わりは null */
	nextTopWindow(prev: Handle | null): Handle | null;
	windowPid(hwnd: Handle): number;
	/** WM_CLOSE を投げる (PostMessageW)。成功したか */
	postClose(hwnd: Handle): boolean;
}

export const ProcessQueryLimited = 0x1000;
export const ProcessTerminate = 0x0001;
export const Synchronize = 0x100000;
const TokenQuery = 0x0008;
const TokenUser = 1;
const TokenSessionIdClass = 12;
const WmClose = 0x0010;

/** 自分のトークンから取った、SID とセッション番号 */
export interface Identity { sid: Buffer; sessionId: number }

export function ownIdentity(n: Native): Identity {
	const cur = n.currentProcess();
	const token = n.openProcessToken(cur);
	if (token === null) { throw new Error('自分のトークンを開けない'); }
	try {
		const sid = n.tokenUserSid(token);
		const sessionId = n.tokenSessionId(token);
		if (sid === null || sessionId === null) { throw new Error('自分のトークンから SID ・ セッション番号を取れない'); }
		return { sid, sessionId };
	} finally {
		n.closeHandle(token);
	}
}

/**
 * TOKEN_USER の先頭 8 バイトのポインタ (SID の絶対アドレス) を、buf の先頭アドレス base を引いた位置に直して、SID を切り出す。
 * 範囲外 ・ SubAuthorityCount が 15 を超える ・ SID が buf からはみ出す場合は null
 */
export function sidFromTokenUser(buf: Buffer, base: bigint): Buffer | null {
	if (buf.length < 8) { return null; }
	const off = buf.readBigUInt64LE(0) - base;
	if (off < 0n || off + 8n > BigInt(buf.length)) { return null; }
	const pos = Number(off);
	const count = buf[pos + 1];
	if (count > 15 || pos + 8 + 4 * count > buf.length) { return null; }
	return Buffer.from(buf.subarray(pos, pos + 8 + 4 * count));
}

export function baseName(p: string): string {
	const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
	return i < 0 ? p : p.slice(i + 1);
}

/** TokenUser ・ TokenSessionId を読む処理は、bun と koffi で共通にする (GetTokenInformation だけが違う) */
function makeNative(raw: {
	addressOf(buf: Buffer): bigint;
	nt(buf: Buffer, size: number, ret: Buffer): number;
	openProcess(access: number, pid: number): Handle;
	lastError(): number;
	closeHandle(h: Handle): void;
	currentProcess(): Handle;
	openProcessToken(process: Handle, out: Buffer): boolean;
	handleFrom(out: Buffer): Handle;
	getTokenInformation(token: Handle, cls: number, buf: Buffer, ret: Buffer): boolean;
	queryImageName(process: Handle, buf: Buffer, size: Buffer): boolean;
	terminate(process: Handle): boolean;
	waitFor(process: Handle, ms: number): number;
	findWindowEx(prev: Handle | null): Handle | null;
	windowPid(hwnd: Handle, out: Buffer): void;
	postMessage(hwnd: Handle, msg: number): boolean;
}): Native {
	return {
		addressOf: (b) => raw.addressOf(b),
		ntQuerySystemInformation: (b, size, ret) => raw.nt(b, size, ret),
		openProcess: (access, pid) => {
			const h = raw.openProcess(access, pid);
			if (!h) { return { error: raw.lastError() }; }
			return { handle: h };
		},
		closeHandle: (h) => raw.closeHandle(h),
		currentProcess: () => raw.currentProcess(),
		openProcessToken: (p) => {
			const out = Buffer.alloc(8);
			if (!raw.openProcessToken(p, out)) { return null; }
			return raw.handleFrom(out);
		},
		tokenUserSid: (t) => {
			const buf = Buffer.alloc(512);
			if (!raw.getTokenInformation(t, TokenUser, buf, Buffer.alloc(4))) { return null; }
			return sidFromTokenUser(buf, raw.addressOf(buf));
		},
		tokenSessionId: (t) => {
			const buf = Buffer.alloc(4);
			if (!raw.getTokenInformation(t, TokenSessionIdClass, buf, Buffer.alloc(4))) { return null; }
			return buf.readUInt32LE(0);
		},
		imageBaseName: (p) => {
			// 長いパス (最大 32767 文字) でも失敗しない大きさ
			const buf = Buffer.alloc(32768 * 2);
			const size = Buffer.alloc(4);
			size.writeUInt32LE(32768, 0);
			if (!raw.queryImageName(p, buf, size)) { return null; }
			return baseName(buf.toString('utf16le', 0, size.readUInt32LE(0) * 2));
		},
		terminate: (p) => raw.terminate(p),
		waitFor: (p, ms) => raw.waitFor(p, ms),
		nextTopWindow: (prev) => raw.findWindowEx(prev),
		windowPid: (w) => {
			const out = Buffer.alloc(4);
			raw.windowPid(w, out);
			return out.readUInt32LE(0);
		},
		postClose: (w) => raw.postMessage(w, WmClose),
	};
}

let cache: Native | null = null;

export async function loadNative(): Promise<Native> {
	if (cache) { return cache; }
	if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
		// node では koffi で呼ぶ。Buffer はそのまま void * に渡せる
		const koffi = (await import('koffi' as string)).default;
		const k32 = koffi.load('kernel32.dll');
		const user32 = koffi.load('user32.dll');
		const ntdll = koffi.load('ntdll.dll');
		const adv = koffi.load('advapi32.dll');
		const f = {
			nt: ntdll.func('int32 __stdcall NtQuerySystemInformation(int32, void *, uint32, void *)'),
			open: k32.func('void * __stdcall OpenProcess(uint32, int, uint32)'),
			lastError: k32.func('uint32 __stdcall GetLastError()'),
			close: k32.func('int __stdcall CloseHandle(void *)'),
			cur: k32.func('void * __stdcall GetCurrentProcess()'),
			tokenOpen: adv.func('int __stdcall OpenProcessToken(void *, uint32, void *)'),
			tokenInfo: adv.func('int __stdcall GetTokenInformation(void *, int32, void *, uint32, void *)'),
			image: k32.func('int __stdcall QueryFullProcessImageNameW(void *, uint32, void *, void *)'),
			term: k32.func('int __stdcall TerminateProcess(void *, uint32)'),
			wait: k32.func('uint32 __stdcall WaitForSingleObject(void *, uint32)'),
			find: user32.func('void * __stdcall FindWindowExW(void *, void *, void *, void *)'),
			wpid: user32.func('uint32 __stdcall GetWindowThreadProcessId(void *, void *)'),
			post: user32.func('int __stdcall PostMessageW(void *, uint32, uintptr_t, intptr_t)'),
		};
		cache = makeNative({
			addressOf: (b) => {
				const holder = koffi.alloc('void *', 1);
				koffi.encode(holder, 'void *', b);
				return BigInt(koffi.address(koffi.decode(holder, 'void *')));
			},
			nt: (b, size, ret) => f.nt(5, b, size, ret),
			openProcess: (a, pid) => f.open(a, 0, pid),
			lastError: () => f.lastError(),
			closeHandle: (h) => { f.close(h); },
			currentProcess: () => f.cur(),
			openProcessToken: (p, out) => f.tokenOpen(p, TokenQuery, out) !== 0,
			handleFrom: (out) => koffi.decode(out, 'void *'),
			getTokenInformation: (t, cls, buf, ret) => f.tokenInfo(t, cls, buf, buf.length, ret) !== 0,
			queryImageName: (p, buf, size) => f.image(p, 0, buf, size) !== 0,
			terminate: (p) => f.term(p, 1) !== 0,
			waitFor: (p, ms) => f.wait(p, ms),
			findWindowEx: (prev) => { const w = f.find(null, prev, null, null); return koffi.address(w) === 0n ? null : w; },
			windowPid: (w, out) => { f.wpid(w, out); },
			postMessage: (w, msg) => f.post(w, msg, 0, 0) !== 0,
		});
		return cache;
	}
	// 直に 'bun:ffi' と書くと node の型定義に無いため tsc が止まる。組み立ててから読む
	const { dlopen, FFIType, ptr } = await import('bun' + ':ffi');
	const P = FFIType.ptr;
	const u32 = FFIType.u32;
	const i32 = FFIType.i32;
	const k32 = dlopen('kernel32.dll', {
		OpenProcess: { args: [u32, i32, u32], returns: P },
		GetLastError: { args: [], returns: u32 },
		CloseHandle: { args: [P], returns: i32 },
		GetCurrentProcess: { args: [], returns: P },
		QueryFullProcessImageNameW: { args: [P, u32, P, P], returns: i32 },
		TerminateProcess: { args: [P, u32], returns: i32 },
		WaitForSingleObject: { args: [P, u32], returns: u32 },
	}).symbols;
	const adv = dlopen('advapi32.dll', {
		OpenProcessToken: { args: [P, u32, P], returns: i32 },
		GetTokenInformation: { args: [P, i32, P, u32, P], returns: i32 },
	}).symbols;
	const nt = dlopen('ntdll.dll', {
		NtQuerySystemInformation: { args: [i32, P, u32, P], returns: i32 },
	}).symbols;
	const user32 = dlopen('user32.dll', {
		FindWindowExW: { args: [P, P, P, P], returns: P },
		GetWindowThreadProcessId: { args: [P, P], returns: u32 },
		PostMessageW: { args: [P, u32, FFIType.u64, FFIType.i64], returns: i32 },
	}).symbols;
	cache = makeNative({
		addressOf: (b) => BigInt(ptr(b)),
		nt: (b, size, ret) => nt.NtQuerySystemInformation(5, ptr(b), size, ptr(ret)),
		openProcess: (a, pid) => k32.OpenProcess(a, 0, pid),
		lastError: () => k32.GetLastError(),
		closeHandle: (h) => { k32.CloseHandle(h as never); },
		currentProcess: () => k32.GetCurrentProcess(),
		openProcessToken: (p, out) => adv.OpenProcessToken(p as never, TokenQuery, ptr(out)) !== 0,
		handleFrom: (out) => Number(out.readBigUInt64LE(0)),
		getTokenInformation: (t, cls, buf, ret) => adv.GetTokenInformation(t as never, cls, ptr(buf), buf.length, ptr(ret)) !== 0,
		queryImageName: (p, buf, size) => k32.QueryFullProcessImageNameW(p as never, 0, ptr(buf), ptr(size)) !== 0,
		terminate: (p) => k32.TerminateProcess(p as never, 1) !== 0,
		waitFor: (p, ms) => k32.WaitForSingleObject(p as never, ms),
		findWindowEx: (prev) => { const w = user32.FindWindowExW(null, (prev ?? null) as never, null, null); return w ? w : null; },
		windowPid: (w, out) => { user32.GetWindowThreadProcessId(w as never, ptr(out)); },
		postMessage: (w, msg) => user32.PostMessageW(w as never, msg, 0n, 0n) !== 0,
	});
	return cache;
}
