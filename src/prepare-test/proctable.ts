/*
	プロセスの表 (NtQuerySystemInformation の SystemProcessInformation) の読み。決定 309-A ・ 310-A。
	1 回の呼び出しで、全プロセスの PID ・ セッション番号 ・ イメージ名が同じ項目から取れる。x64 の位置だけを扱う。
	  NextEntryOffset @0 (u32) / ImageName.Length @56 (u16, バイト) / ImageName.Buffer @64 (u64, 絶対アドレス)
	  / UniqueProcessId @80 (u64) / SessionId @100 (u32)。1 項目の最小は 104 バイト
*/

export interface ProcEntry { pid: number; sessionId: number; name: string }

export type Parsed = { ok: true; entries: ProcEntry[] } | { ok: false; reason: string };

const MinEntry = 104;
/** 無限に回らないための上限 (実機は数百 ・ 多くても数千) */
const MaxEntries = 100000;
const StatusInfoLengthMismatch = 0xC0000004;
const InitialSize = 1024 * 1024;
const Margin = 64 * 1024;
/** バッファが足りないときの取り直しの上限 (最初の 1 回のほかに) */
export const MaxRetries = 5;

/**
 * 表を読む。バッファの範囲を超える位置は読まない (壊れた表は ok: false)。
 * base は、このバッファの先頭のアドレス (ImageName.Buffer の絶対アドレスを、バッファ内の位置に直す)
 */
export function parseProcessTable(buf: Buffer, returned: number, base: bigint): Parsed {
	const limit = Math.min(returned, buf.length);
	const entries: ProcEntry[] = [];
	let pos = 0;
	for (let i = 0; i < MaxEntries; i++) {
		if (pos + MinEntry > limit) { return { ok: false, reason: '項目が範囲を超える' }; }
		const next = buf.readUInt32LE(pos);
		const len = buf.readUInt16LE(pos + 56);
		const ptr = buf.readBigUInt64LE(pos + 64);
		let name = '';
		if (len > 0) {
			const off = ptr - base;
			if (off < 0n || off + BigInt(len) > BigInt(limit) || len % 2 !== 0) { return { ok: false, reason: 'イメージ名の位置が範囲を超える' }; }
			name = buf.toString('utf16le', Number(off), Number(off) + len);
		}
		entries.push({
			pid: Number(buf.readBigUInt64LE(pos + 80)),
			sessionId: buf.readUInt32LE(pos + 100),
			name,
		});
		if (next === 0) { return { ok: true, entries }; }
		if (next < MinEntry) { return { ok: false, reason: '次の項目への差が小さすぎる' }; }
		pos += next;
	}
	return { ok: false, reason: '項目が多すぎる' };
}

/**
 * 表を取る。STATUS_INFO_LENGTH_MISMATCH (符号つきで負の値で返る) のときは、必要な大きさ + 64 KiB で取り直す (上限 MaxRetries 回)。
 * 成功は 0 だけ。ほかの値 ・ 壊れた表は、区分を推測せず失敗にする (例外)
 */
export function readProcessTable(
	query: (buf: Buffer, size: number) => { status: number; returned: number },
	addressOf: (buf: Buffer) => bigint,
): ProcEntry[] {
	let size = InitialSize;
	for (let attempt = 0; attempt <= MaxRetries; attempt++) {
		const buf = Buffer.alloc(size);
		const r = query(buf, size);
		const status = r.status >>> 0;
		if (status === StatusInfoLengthMismatch) {
			size = Math.max(r.returned, size) + Margin;
			continue;
		}
		if (status !== 0) { throw new Error('NtQuerySystemInformation が失敗した (NTSTATUS 0x' + status.toString(16) + ')'); }
		const p = parseProcessTable(buf, r.returned, addressOf(buf));
		if (!p.ok) { throw new Error('プロセスの表が壊れている: ' + p.reason); }
		return p.entries;
	}
	throw new Error('プロセスの表の大きさが安定しない (取り直しの上限 ' + MaxRetries + ' 回を超えた)');
}
