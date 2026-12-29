/*
	prepare-test のテスト。

	試験の前に、許可リスト (etc/prepare-test.ini の [allow]) にある exe を止める道具。
	計画: notes/10_plan/i261203-02-prepare-test.html (第 5 章: 決定 303-A ・ 304-C ・ 305-A ・ 306-A ・ 307-A ・ 308-A ・ 309-A ・ 310-A)

	- ini の読み・引数の検査・--ini の置き場・止める手順は、部品を直接呼んで確かめる (止める部分は差し替える)
	- プロセスの表 (NtQuerySystemInformation) の読みは、作った表 (バッファ) を渡して確かめる
	- Win32 の呼び出し (Native) は、偽の部品に差し替えて、3 区分 ・ 強制終了の確かめ直し ・ 窓へ閉じる要求 ・ 自己検査を確かめる
	- 実際の止まり方は、ping.exe を試験だけの名前でコピーして起動し、止めて確かめる (利用者の実プロセスには触れない)
	- 試験で見られない部分: 別のユーザの同名のプロセス・昇格したプロセス (昇格した ping.exe のコピーは、計画の実測の項目)・PID の再利用
*/

import './test-mark.ts';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIni } from '../../src/prepare-test/ini.ts';
import { isUnderTmp, isWindows, parseArgs } from '../../src/prepare-test/args.ts';
import { prepare, type Deps, type Listing } from '../../src/prepare-test/core.ts';
import { MaxRetries, parseProcessTable, readProcessTable, type ProcEntry } from '../../src/prepare-test/proctable.ts';
import { createDeps, readRealTable, realDeps } from '../../src/prepare-test/deps.ts';
import { loadNative, ownIdentity, sidFromTokenUser, type Handle, type Native, type OpenResult } from '../../src/prepare-test/native.ts';
import { runCli } from '../../src/prepare-test/cli.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tool = path.join(root, 'src', 'prepare-test', 'main.ts');

let pass = 0;
let fail = 0;

function ok(name: string): void {
	pass++;
	console.log('  [OK] ' + name);
}

function ng(name: string, detail: string): void {
	fail++;
	console.log('  [NG] ' + name + '  ' + detail);
}

function assertEqual(name: string, expected: unknown, actual: unknown): void {
	const e = JSON.stringify(expected);
	const a = JSON.stringify(actual);
	if (e === a) { ok(name); } else { ng(name, '期待 ' + e + ' / 実際 ' + a); }
}

function assertTrue(name: string, value: boolean, detail: string): void {
	if (value) { ok(name); } else { ng(name, detail); }
}

console.log('');
console.log('=== prepare-test のテスト ===');
console.log('');

// ---- ini の読み ----
console.log('--- ini の読み ---');
{
	const r = parseIni('; コメント\n[allow]\nexe = fm.exe\n');
	assertEqual('正しい形: exe が 1 つ', { ok: true, exes: ['fm.exe'] }, r);
}
{
	assertEqual('# のコメントと空行を無視する', { ok: true, exes: ['fm.exe'] }, parseIni('# a\n\n[allow]\n# b\nexe=fm.exe\n'));
	assertEqual('BOM 付きと CRLF を受ける', { ok: true, exes: ['fm.exe'] }, parseIni('\uFEFF[allow]\r\nexe = fm.exe\r\n'));
	assertEqual('= の前後の空白を無視する', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe   =   fm.exe  \n'));
	assertEqual('セクション名と鍵の大小を区別しない', { ok: true, exes: ['fm.exe'] }, parseIni('[ALLOW]\nEXE = fm.exe\n'));
	assertEqual('値の大小は小文字にそろえる', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe = FM.EXE\n'));
	assertEqual('同じ exe の重複は 1 つにする', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe = fm.exe\nexe = FM.exe\n'));
	assertEqual('exe を複数並べる', { ok: true, exes: ['fm.exe', 'b.exe'] }, parseIni('[allow]\nexe = fm.exe\nexe = b.exe\n'));
	assertEqual('ほかのセクションは無視する', { ok: true, exes: ['fm.exe'] }, parseIni('[settings]\ngrace = 3\n[allow]\nexe = fm.exe\n'));
}
{
	assertTrue('空のファイルは失敗', !parseIni('').ok, '');
	assertTrue('コメントだけは失敗', !parseIni('; a\n# b\n').ok, '');
	assertTrue('[allow] が無いと失敗', !parseIni('exe = fm.exe\n').ok, '');
	assertTrue('[allow] に exe が 1 つも無いと失敗', !parseIni('[allow]\n').ok, '');
	assertTrue('[allow] に exe 以外の鍵があると失敗', !parseIni('[allow]\nexe = fm.exe\nname = x.exe\n').ok, '');
	assertTrue('.exe で終わらない値は失敗', !parseIni('[allow]\nexe = fm\n').ok, '');
	assertTrue('パスの区切りを含む値は失敗', !parseIni('[allow]\nexe = C:/a/fm.exe\n').ok, '');
	assertTrue('ワイルドカードを含む値は失敗', !parseIni('[allow]\nexe = f*.exe\n').ok, '');
}

// ---- 引数の検査 ----
console.log('--- 引数の検査 ---');
{
	assertEqual('exe 名と --dry-run --json', { ok: true, names: ['fm.exe'], dryRun: true, json: true }, parseArgs(['fm.exe', '--dry-run', '--json']));
	assertEqual('同じ名前を 2 回書いても 1 回', ['fm.exe'], (parseArgs(['fm.exe', 'FM.exe']) as { names: string[] }).names);
	assertEqual('--ini を受ける', 'tmp/a.ini', (parseArgs(['fm.exe', '--ini', 'tmp/a.ini']) as { ini?: string }).ini);
	assertTrue('引数なしは失敗', !parseArgs([]).ok, '');
	assertTrue('知らないオプションは失敗', !parseArgs(['fm.exe', '--nothing']).ok, '');
	assertTrue('--ini に値が無いと失敗', !parseArgs(['fm.exe', '--ini']).ok, '');
	assertTrue('パスの区切りを含む名前は失敗', !parseArgs(['a/fm.exe']).ok && !parseArgs(['a\\fm.exe']).ok, '');
	assertTrue('ワイルドカードを含む名前は失敗', !parseArgs(['f*.exe']).ok && !parseArgs(['f?.exe']).ok, '');
	assertTrue('.exe で終わらない名前は失敗', !parseArgs(['fm']).ok, '');
	assertEqual('Windows は受ける', true, isWindows('win32'));
	assertEqual('Windows 以外は断る', false, isWindows('linux'));
}

// ---- --ini の置き場 ----
console.log('--- --ini の置き場 ---');
{
	const r = path.join(root, 'tmp');
	assertEqual('tmp/ の下は受ける', true, isUnderTmp(path.join(r, 'a', 'x.ini'), root));
	assertEqual('相対パスの tmp/x.ini は受ける (カレントがルートのとき)', true, isUnderTmp(path.join(r, 'x.ini'), root));
	assertEqual('tmp/../etc/x.ini は断る', false, isUnderTmp(path.join(r, '..', 'etc', 'x.ini'), root));
	assertEqual('/ と \\ が混ざった tmp/../ も断る', false, isUnderTmp(r.replace(/\\/g, '/') + '\\..\\etc/x.ini', root));
	assertEqual('tmp/ の外は断る', false, isUnderTmp(path.join(root, 'etc', 'x.ini'), root));
	assertEqual('tmp-other/ は断る (前方一致で通さない)', false, isUnderTmp(path.join(root, 'tmp-other', 'x.ini'), root));
	assertEqual('tmp そのもの (ファイルでない) は断る', false, isUnderTmp(r, root));
}

// ---- プロセスの表 (NtQuerySystemInformation の SystemProcessInformation) の読み ----
console.log('--- プロセスの表の読み ---');

const Base = 0x7000_0000n;
const EntrySize = 256;
type Row = { pid: number; session: number; name: string };

/** x64 の配置 (NextEntryOffset 0 ・ ImageName 56 (Length) と 64 (Buffer) ・ PID 80 ・ SessionId 100) で、表を作る。名前は、表の後ろに置く */
function buildTable(rows: Row[], base: bigint = Base): { buf: Buffer; returned: number } {
	const nameArea = rows.length * EntrySize;
	const names = rows.map((r) => Buffer.from(r.name, 'utf16le'));
	const total = nameArea + names.reduce((a, b) => a + b.length, 0);
	const buf = Buffer.alloc(total);
	let nameOff = nameArea;
	rows.forEach((r, i) => {
		const pos = i * EntrySize;
		buf.writeUInt32LE(i === rows.length - 1 ? 0 : EntrySize, pos);
		const nb = names[i];
		buf.writeUInt16LE(nb.length, pos + 56);
		buf.writeUInt16LE(nb.length + 2, pos + 58);
		buf.writeBigUInt64LE(nb.length > 0 ? base + BigInt(nameOff) : 0n, pos + 64);
		nb.copy(buf, nameOff);
		nameOff += nb.length;
		buf.writeBigUInt64LE(BigInt(r.pid), pos + 80);
		buf.writeUInt32LE(r.session, pos + 100);
	});
	return { buf, returned: total };
}

{
	const t = buildTable([{ pid: 0, session: 0, name: '' }, { pid: 4, session: 0, name: 'System' }, { pid: 1234, session: 1, name: 'FM.EXE' }]);
	const r = parseProcessTable(t.buf, t.returned, Base);
	assertTrue('表を読める', r.ok, JSON.stringify(r));
	const e = r.ok ? r.entries : [];
	assertEqual('PID ・ セッション番号 ・ イメージ名を同じ項目から読む', [{ pid: 0, sessionId: 0, name: '' }, { pid: 4, sessionId: 0, name: 'System' }, { pid: 1234, sessionId: 1, name: 'FM.EXE' }], e);
}
{
	const t = buildTable([{ pid: 1, session: 1, name: 'a.exe' }, { pid: 2, session: 1, name: 'b.exe' }]);
	// ImageName.Buffer が、バッファの前 (先頭アドレスより小さい) を指す
	const before = Buffer.from(t.buf);
	before.writeBigUInt64LE(Base - 16n, 64);
	assertEqual('イメージ名の位置がバッファの前を指す表は、壊れた表', false, parseProcessTable(before, before.length, Base).ok);
	// ImageName.Buffer + Length が、返った大きさを超える
	const after = Buffer.from(t.buf);
	after.writeBigUInt64LE(Base + BigInt(after.length - 2), 64);
	assertEqual('イメージ名が返った大きさを超える表は、壊れた表', false, parseProcessTable(after, after.length, Base).ok);
}
{
	const t = buildTable([{ pid: 1, session: 1, name: 'a.exe' }, { pid: 2, session: 1, name: 'b.exe' }, { pid: 3, session: 1, name: 'c.exe' }]);
	const far = Buffer.from(t.buf);
	far.writeUInt32LE(0x7fffff00, 0);
	assertEqual('NextEntryOffset が範囲外の表は、壊れた表', false, parseProcessTable(far, far.length, Base).ok);
	const loop = Buffer.from(t.buf);
	loop.writeUInt32LE(8, 0);
	assertEqual('NextEntryOffset が小さい値 (輪になる) の表は、壊れた表', false, parseProcessTable(loop, loop.length, Base).ok);
	// 最後の項目が切れている: 最後の項目の位置 + 104 が、返った大きさを超える
	const cut = parseProcessTable(t.buf, 2 * EntrySize + 100, Base);
	assertEqual('最後の項目が切れている表は、壊れた表 (範囲外を読まない)', false, cut.ok);
	assertEqual('空の表 (0 バイト) は、壊れた表', false, parseProcessTable(Buffer.alloc(0), 0, Base).ok);
}

// ---- 表の取得 (バッファの大きさの再試行) ----
console.log('--- 表の取得 (STATUS_INFO_LENGTH_MISMATCH の再試行) ---');
{
	const t = buildTable([{ pid: process.pid, session: 1, name: 'x.exe' }]);
	const mismatch = 0xC0000004 | 0; // 符号つきの負の値で返る (bun:ffi の i32 ・ koffi の int32)
	const sizes: number[] = [];
	const addr = () => Base;
	const okQuery = (buf: Buffer, size: number): { status: number; returned: number } => {
		sizes.push(size);
		t.buf.copy(buf);
		return { status: 0, returned: t.returned };
	};
	const r1 = readProcessTable(okQuery, addr);
	assertEqual('1 回で取れたら、1 回だけ呼ぶ', 1, sizes.length);
	assertEqual('取れた表の項目', [{ pid: process.pid, sessionId: 1, name: 'x.exe' }], r1);

	sizes.length = 0;
	let calls = 0;
	const needed = 5_000_000;
	const retry = (buf: Buffer, size: number): { status: number; returned: number } => {
		calls++;
		sizes.push(size);
		if (calls === 1) { return { status: mismatch, returned: needed }; }
		t.buf.copy(buf);
		return { status: 0, returned: t.returned };
	};
	const r2 = readProcessTable(retry, addr);
	assertEqual('1 回目に MISMATCH (負の値) のとき、2 回目で通る', 2, calls);
	assertEqual('取り直しの大きさは、必要な大きさ + 64 KiB', needed + 65536, sizes[1]);
	assertEqual('2 回目で取れた表の項目', [{ pid: process.pid, sessionId: 1, name: 'x.exe' }], r2);

	let always = 0;
	let thrown = '';
	try { readProcessTable((_b, _s) => { always++; return { status: mismatch, returned: 2_000_000 }; }, addr); } catch (e) { thrown = e instanceof Error ? e.message : String(e); }
	assertEqual('取り直しの上限を超えたら、失敗する (最初の 1 回 + 上限の回数だけ呼ぶ)', MaxRetries + 1, always);
	assertEqual('上限は 5 回', 5, MaxRetries);
	assertTrue('上限を超えた失敗の文を出す', thrown !== '', thrown);

	let other = '';
	try { readProcessTable(() => ({ status: 0xC0000005 | 0, returned: 0 }), addr); } catch (e) { other = e instanceof Error ? e.message : String(e); }
	assertTrue('MISMATCH 以外の失敗は、取り直さずに失敗する', other !== '', other);
	let positive = '';
	try { readProcessTable(() => ({ status: 0x40000000, returned: 0 }), addr); } catch (e) { positive = e instanceof Error ? e.message : String(e); }
	assertTrue('成功は 0 だけ (0 以外の正の値も失敗)', positive !== '', positive);

	let broken = '';
	try { readProcessTable((buf) => { buf.fill(0); buf.writeUInt32LE(8, 0); return { status: 0, returned: 4096 }; }, addr); } catch (e) { broken = e instanceof Error ? e.message : String(e); }
	assertTrue('壊れた表は、失敗する (区分を推測しない)', broken.includes('壊れ'), broken);
}

// ---- 偽の Win32 (Native) ----
console.log('--- 偽の Win32 での区分 ・ 強制終了 ・ 窓 ・ 自己検査 ---');

const SidMe = Buffer.from([1, 2, 0, 0, 0, 0, 0, 5, 21, 0, 0, 0, 1, 0, 0, 0]);
const SidOther = Buffer.from([1, 2, 0, 0, 0, 0, 0, 5, 21, 0, 0, 0, 2, 0, 0, 0]);
const OwnSession = 1;

/** how: 'ok' = 開けて SID を読める / 数 = OpenProcess の失敗 (Win32 のエラー番号) / 'token' = 開けるがトークンを開けない */
type Fake = { pid: number; name: string; session: number; sid?: 'me' | 'other'; how?: 'ok' | 'token' | number; image?: string; gone?: boolean };
type FakeWindow = { hwnd: number; pid: number; postOk?: boolean };

function makeNative(procs: Fake[], opts: { windows?: FakeWindow[]; tokenSession?: number } = {}): { native: Native; stats: { queries: number; posted: number[]; terminated: number[]; closed: number; events: string[] } } {
	const stats = { queries: 0, posted: [] as number[], terminated: [] as number[], closed: 0, events: [] as string[] };
	const byHandle = new Map<number, Fake>();
	let nextHandle = 1000;
	const rowsOf = (all: boolean): Row[] => [{ pid: process.pid, session: OwnSession, name: path.basename(process.execPath) }, ...procs.filter((p) => all || !p.gone).map((p) => ({ pid: p.pid, session: p.session, name: p.name }))];
	const windows = opts.windows ?? [];
	const native: Native = {
		addressOf: () => Base,
		ntQuerySystemInformation: (b, size, ret) => {
			stats.queries++;
			// gone の PID は、1 回目の表にだけ居る (一覧のあとに終わったプロセス)
			const t = buildTable(rowsOf(stats.queries === 1));
			ret.writeUInt32LE(t.returned, 0);
			if (size < t.returned) { return 0xC0000004 | 0; }
			t.buf.copy(b);
			return 0;
		},
		openProcess: (_access, pid): OpenResult => {
			if (pid === process.pid) { const h = nextHandle++; byHandle.set(h, { pid, name: path.basename(process.execPath), session: OwnSession, sid: 'me', how: 'ok' }); return { handle: h }; }
			const p = procs.find((x) => x.pid === pid);
			if (!p) { return { error: 87 }; }
			if (typeof p.how === 'number') { return { error: p.how }; }
			const h = nextHandle++;
			byHandle.set(h, p);
			return { handle: h };
		},
		closeHandle: () => { stats.closed++; },
		currentProcess: () => -1,
		openProcessToken: (h) => {
			if (h === -1) { return 'own-token'; }
			const p = byHandle.get(h as number);
			if (!p || p.how === 'token') { return null; }
			return 'token-' + p.pid;
		},
		tokenUserSid: (t) => {
			if (t === 'own-token') { return SidMe; }
			const pid = Number(String(t).slice('token-'.length));
			const p = pid === process.pid ? { sid: 'me' } : procs.find((x) => x.pid === pid);
			return p?.sid === 'other' ? SidOther : SidMe;
		},
		tokenSessionId: (t) => (t === 'own-token' ? (opts.tokenSession ?? OwnSession) : null),
		imageBaseName: (h) => {
			const p = byHandle.get(h as number);
			if (!p) { return null; }
			return p.image ?? p.name;
		},
		terminate: (h) => { const p = byHandle.get(h as number); if (p) { stats.terminated.push(p.pid); stats.events.push('terminate:' + p.pid); } return true; },
		waitFor: (h, ms) => { const p = byHandle.get(h as number); stats.events.push('wait:' + (p?.pid ?? 0) + ':' + ms); return 0; },
		nextTopWindow: (prev) => {
			const i = prev === null ? 0 : windows.findIndex((w) => w.hwnd === prev) + 1;
			return i < windows.length ? windows[i].hwnd : null;
		},
		windowPid: (w) => windows.find((x) => x.hwnd === w)?.pid ?? 0,
		postClose: (w) => { const f = windows.find((x) => x.hwnd === w); if (f?.postOk !== false) { stats.posted.push(f?.pid ?? 0); return true; } return false; },
	};
	return { native, stats };
}

const own = { sid: SidMe, sessionId: OwnSession };

{
	// 3 区分: 自分 ・ 別のユーザ ・ 開けない
	const f = makeNative([
		{ pid: 10, name: 'FM.exe', session: 1, sid: 'me' },
		{ pid: 11, name: 'fm.exe', session: 1, sid: 'other' },
		{ pid: 12, name: 'fm.exe', session: 1, how: 5 },
		{ pid: 13, name: 'fm.exe', session: 2, how: 5 },
		{ pid: 14, name: 'fm.exe', session: 1, how: 'token' },
		{ pid: 15, name: 'fm.exe', session: 2, how: 'token' },
		{ pid: 16, name: 'fm.exe', session: 1, how: 87, gone: true },
		{ pid: 17, name: 'other.exe', session: 1, sid: 'me' },
		// 理由の値 (87) を、別の Win32 の呼び出しが上書きして読み違えても、取り直した表に居れば区分へ入れる (昇格した自分の fm.exe を、黙って 0 にしない)
		{ pid: 18, name: 'fm.exe', session: 1, how: 87 },
	]);
	const d = createDeps(f.native, own);
	const l = d.list('fm.exe');
	assertEqual('SID が自分と同じなら、自分の分 (名前の大小は区別しない)', [10], l.mine);
	assertEqual('SID が別なら別のユーザの分。トークンを開けず別のセッションなら、別のユーザの分 (308-A)', [11, 13, 15], l.others);
	assertEqual('トークンを開けず自分と同じセッションなら、開けない分 (307-A ・ 308-A)。理由が 87 でも取り直した表に居れば、開けない分 (18)', [12, 14, 18], l.unopenable);
	assertEqual('開けなかった PID が、取り直した表に居なければ終わったものとして、どの区分にも数えない (閉じかけを開けない分にしない)', false, [...l.mine, ...l.others, ...l.unopenable].includes(16));
	assertEqual('名前が違う PID は、どの区分にも入らない', false, [...l.mine, ...l.others, ...l.unopenable].includes(17));
	const all = [...l.mine, ...l.others, ...l.unopenable];
	assertEqual('名前が一致した PID は、3 つのうち 1 つだけに入る (重複も漏れも無い。87 を除く)', [10, 11, 12, 13, 14, 15, 18], [...all].sort((a, b) => a - b));
	assertEqual('開けなかった PID があるとき、表の取得は 2 回 (1 回目と、開けなかった PID を確かめ直す 2 回目)', 2, f.stats.queries);
	const clean = makeNative([{ pid: 10, name: 'fm.exe', session: 1, sid: 'me' }]);
	createDeps(clean.native, own).list('fm.exe');
	assertEqual('開けなかった PID が無いとき、list(name) 1 回につき、表の取得は 1 回 (310-A)', 1, clean.stats.queries);
}
{
	// 窓へ閉じる要求: 送った窓の数を返し、対象の PID の窓だけに送る
	const f = makeNative([{ pid: 10, name: 'fm.exe', session: 1, sid: 'me' }], {
		windows: [{ hwnd: 1, pid: 10 }, { hwnd: 2, pid: 99 }, { hwnd: 3, pid: 10 }, { hwnd: 4, pid: 10, postOk: false }],
	});
	const d = createDeps(f.native, own);
	assertEqual('送った窓の数を返す (PostMessage が成功した分だけ数える)', 2, d.requestClose([10], 'fm.exe'));
	assertEqual('対象の PID の窓にだけ送る (別の PID の窓には送らない)', [10, 10], f.stats.posted);
	assertEqual('窓を持たない PID は 0', 0, d.requestClose([55], 'fm.exe'));
}
{
	// 強制終了: 止めるときのハンドルで、SID とイメージ名を確かめ直す
	const f = makeNative([
		{ pid: 10, name: 'fm.exe', session: 1, sid: 'me' },
		{ pid: 11, name: 'fm.exe', session: 1, sid: 'me', image: 'other.exe' },
		{ pid: 12, name: 'fm.exe', session: 1, sid: 'other' },
		{ pid: 13, name: 'fm.exe', session: 1, how: 'token' },
		{ pid: 14, name: 'fm.exe', session: 1, how: 5 },
	]);
	const d = createDeps(f.native, own);
	d.forceKill([10, 11, 12, 13, 14, 15], 'fm.exe');
	assertEqual('名前も SID も合う PID だけを止める。名前が変わった ・ SID が違う ・ トークンを確かめ直せない ・ 開けない ・ 消えた PID は、止めない', [10], f.stats.terminated);
}
{
	// 停止の待ちは全体で 3 秒。先に全部 terminate し、そのあとまとめて待つ (止まらないものが n 個でも 3n 秒にならない)
	const f = makeNative([
		{ pid: 10, name: 'fm.exe', session: 1, sid: 'me' },
		{ pid: 11, name: 'fm.exe', session: 1, sid: 'me' },
		{ pid: 12, name: 'fm.exe', session: 1, sid: 'me' },
	]);
	// 偽の時計: waitFor が渡された ms だけ進める (止まらないプロセスが、渡された時間をそのまま使い切る)
	let clock = 0;
	const given: number[] = [];
	const baseWait = f.native.waitFor;
	f.native.waitFor = (h, ms) => { given.push(ms); clock += ms; baseWait(h, ms); return 0x102; };
	createDeps(f.native, own, () => clock).forceKill([10, 11, 12], 'fm.exe');
	assertTrue('待ちの合計が 3000 以下', given.reduce((a, b) => a + b, 0) <= 3000, JSON.stringify(given));
	assertEqual('1 本目が 3000 を使い切ったら、以降は 0', [3000, 0, 0], given);
	const firstWait = f.stats.events.findIndex((e) => e.startsWith('wait:'));
	assertEqual('先に全部 terminate してから待つ', ['terminate:10', 'terminate:11', 'terminate:12'], f.stats.events.slice(0, firstWait));
	const waits = f.stats.events.filter((e) => e.startsWith('wait:')).map((e) => Number(e.split(':')[2]));
	assertEqual('待ちは 3 本分 (1 本ずつ待つが、残りの時間で待つ)', 3, waits.length);
	assertTrue('待ちの 1 本あたりの上限は、全体の 3 秒を超えない', waits.every((w) => w <= 3000), JSON.stringify(waits));
}
{
	// sidFromTokenUser: 先頭のポインタが buf の中を指すときだけ SID を読む。範囲外 ・ SubAuthorityCount > 15 は null
	const make = (ptrOff: bigint, count: number): Buffer => {
		const b = Buffer.alloc(512);
		b.writeBigUInt64LE(Base + ptrOff, 0);
		if (ptrOff >= 0n && ptrOff < 500n) { b[Number(ptrOff)] = 1; b[Number(ptrOff) + 1] = count; }
		else if (ptrOff >= 500n && ptrOff < 510n) { b[Number(ptrOff)] = 1; b[Number(ptrOff) + 1] = count; }
		return b;
	};
	assertEqual('SID を読める (ポインタが buf + 16 を指す)', 8 + 4 * 2, sidFromTokenUser(make(16n, 2), Base)?.length);
	assertEqual('ポインタが buf の外 (前) を指すなら null', null, sidFromTokenUser(make(-64n, 2), Base));
	assertEqual('ポインタが buf の外 (後ろ) を指すなら null', null, sidFromTokenUser(make(100000n, 2), Base));
	assertEqual('SubAuthorityCount が 15 を超えるなら null', null, sidFromTokenUser(make(16n, 16), Base));
	assertEqual('SID が buf からはみ出すなら null', null, sidFromTokenUser(make(500n, 15), Base));
}

// ---- realDeps (arch ・ 読み込みの失敗 ・ 自己検査) ----
await (async () => {
	let arch = '';
	try { await realDeps({ arch: 'arm64', loadNative: async () => makeNative([]).native }); } catch (e) { arch = e instanceof Error ? e.message : String(e); }
	assertTrue('process.arch が x64 以外なら、断る (x64 の位置しか確かめていない)', arch.includes('x64'), arch);

	let loadMsg = '';
	try {
		await realDeps({
			arch: 'x64',
			loadNative: async () => { throw Object.assign(new Error('Cannot find package koffi imported from D:/dummy/secret/user/win32.ts'), { code: 'ERR_MODULE_NOT_FOUND' }); },
		});
	} catch (e) { loadMsg = e instanceof Error ? e.message : String(e); }
	assertTrue('Win32 を読めないときの文は、例外の code を出す', loadMsg.includes('ERR_MODULE_NOT_FOUND'), loadMsg);
	assertTrue('Win32 を読めないときの文は、例外のメッセージ本文 (パスを含みうる) を出さない', !loadMsg.includes('D:/dummy') && !loadMsg.includes('Cannot find'), loadMsg);
	assertTrue('Win32 を読めないときの文は、対処 (bun か npm install) を案内する', loadMsg.includes('npm install') && loadMsg.includes('bun'), loadMsg);

	// 自己検査: 自分の PID のセッション番号が、トークンの値と一致する
	const good = makeNative([]);
	let goodMsg = '';
	try { await realDeps({ arch: 'x64', loadNative: async () => good.native }); } catch (e) { goodMsg = e instanceof Error ? e.message : String(e); }
	assertEqual('自己検査: 位置が合っていれば、部品が返る', '', goodMsg);
	assertEqual('自己検査は、表を 1 回取る', 1, good.stats.queries);

	const shifted = makeNative([], { tokenSession: 7 });
	let shiftedMsg = '';
	try { await realDeps({ arch: 'x64', loadNative: async () => shifted.native }); } catch (e) { shiftedMsg = e instanceof Error ? e.message : String(e); }
	assertTrue('自己検査: 自分の PID のセッション番号がトークンの値と違えば (位置がずれたとみなして)、止める', shiftedMsg.includes('位置が、この Windows と合わない'), shiftedMsg);

	// 自分の PID の項目が表に無い
	const noSelf = makeNative([]);
	const noSelfNative: Native = { ...noSelf.native, ntQuerySystemInformation: (b, size, ret) => {
		const t = buildTable([{ pid: 4, session: 0, name: 'System' }]);
		ret.writeUInt32LE(t.returned, 0);
		if (size < t.returned) { return 0xC0000004 | 0; }
		t.buf.copy(b);
		return 0;
	} };
	let noSelfMsg = '';
	try { await realDeps({ arch: 'x64', loadNative: async () => noSelfNative }); } catch (e) { noSelfMsg = e instanceof Error ? e.message : String(e); }
	assertTrue('自己検査: 自分の PID の項目が表に無ければ、止める', noSelfMsg.includes('位置が、この Windows と合わない'), noSelfMsg);
})();

// ---- 止める手順 (止める部分を差し替える) ----
console.log('--- 止める手順 ---');

type Calls = { close: number[][]; kill: number[][]; slept: number; lists: number };

/** 偽の部品。mine / others / unopenable は「いま」の PID の関数。windows は閉じる要求が送れた窓の数 (既定 1) */
function fakeDeps(opts: {
	mine: () => number[];
	others?: () => number[];
	unopenable?: () => number[];
	windows?: number;
	onClose?: (pids: number[]) => void;
	onKill?: (pids: number[]) => void;
}): { deps: Deps; calls: Calls } {
	const calls: Calls = { close: [], kill: [], slept: 0, lists: 0 };
	const deps: Deps = {
		list: (): Listing => { calls.lists++; return { mine: opts.mine(), others: opts.others?.() ?? [], unopenable: opts.unopenable?.() ?? [] }; },
		requestClose: (pids) => { calls.close.push(pids); opts.onClose?.(pids); return opts.windows ?? 1; },
		forceKill: (pids) => { calls.kill.push(pids); opts.onKill?.(pids); },
		sleep: async (ms) => { calls.slept += ms; },
	};
	return { deps, calls };
}

await (async () => {
	// 窓を持つ exe: 閉じる要求で止まる (強制終了は呼ばれない)
	let alive = [10, 11];
	const f = fakeDeps({ mine: () => alive, onClose: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('閉じる要求で止まれば、強制終了を呼ばない', [], f.calls.kill);
	assertEqual('止めた PID を報告する', [10, 11], r.stopped);
	assertEqual('残りは無い', [], r.remaining);
})();

await (async () => {
	// 窓を持つが閉じない exe: 閉じる要求が効かず、強制終了で止まる (窓の数が 1 以上なら、最大 3 秒待つ)
	let alive = [10, 11];
	const f = fakeDeps({ mine: () => alive, onKill: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('強制終了に、残っている PID を渡す', [[10, 11]], f.calls.kill);
	assertEqual('強制終了で止まった PID を報告する', [10, 11], r.stopped);
	assertTrue('閉じる要求を送った窓が 1 枚以上あれば、最大 3 秒待つ', f.calls.slept >= 3000 && f.calls.slept <= 3000 + 5000, 'slept=' + f.calls.slept);
})();

await (async () => {
	// 305-A: 送った窓が 0 枚 (窓を持たない exe だけ) なら、待たずに強制終了する
	let alive = [10, 11];
	const f = fakeDeps({ mine: () => alive, windows: 0, onKill: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('窓が 0 枚でも、強制終了で止まる', [10, 11], r.stopped);
	assertEqual('送った窓が 0 枚なら、閉じる要求のあとの 3 秒待ちを省く (待ちの時間が 0)', 0, f.calls.slept);
	assertEqual('窓が 0 枚のとき、強制終了を呼ぶ', [[10, 11]], f.calls.kill);
})();

await (async () => {
	// 閉じる要求のあと、一部だけ消える: 残りだけを強制終了する
	let alive = [10, 11];
	const f = fakeDeps({ mine: () => alive, onClose: () => { alive = [11]; }, onKill: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('強制終了は、残った PID だけ', [[11]], f.calls.kill);
	assertEqual('両方止まる', [10, 11], r.stopped);
})();

await (async () => {
	// 0 個: 何も呼ばない
	const f = fakeDeps({ mine: () => [] });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('0 個のときは、閉じる要求も強制終了も呼ばない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	assertEqual('見つけた PID は無い', [], r.found);
	assertEqual('残りは無い', [], r.remaining);
})();

await (async () => {
	// --dry-run: 止めずに対象を出す
	const f = fakeDeps({ mine: () => [10] });
	const r = await prepare('fm.exe', f.deps, { dryRun: true });
	assertEqual('--dry-run は、見つけた PID を出す', [10], r.found);
	assertEqual('--dry-run は、止めない', { close: [], kill: [], stopped: [] }, { close: f.calls.close, kill: f.calls.kill, stopped: r.stopped });
})();

await (async () => {
	// 強制終了しても残る (権限不足など): 残りに数える
	const f = fakeDeps({ mine: () => [10] });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('止められなかった PID は、残りに数える', [10], r.remaining);
	assertEqual('止められなかった PID は、止めた分に入れない', [], r.stopped);
})();

await (async () => {
	// 別のユーザの分: 止めない・残りに数えない。数だけ報告する
	let mine = [10];
	const other = [99];
	const f = fakeDeps({ mine: () => mine, others: () => other, onClose: () => { mine = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('別のユーザの分の PID は、止める対象に入れない', [[10]], f.calls.close);
	assertEqual('別のユーザの分を、数だけ報告する', 1, r.others);
	assertEqual('別のユーザの分は、残りに数えない', [], r.remaining);
})();

await (async () => {
	// 開けない分 (307-A): 止めず、止められない残りとして報告する (自分の分とは別に)
	let mine = [10];
	const f = fakeDeps({ mine: () => mine, unopenable: () => [77], onClose: () => { mine = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('開けない分は、止めない (閉じる要求の対象に入れない)', [[10]], f.calls.close);
	assertEqual('開けない分を、PID で報告する', [77], r.unopenable);
	assertEqual('開けない分は、「新しく起動された」に入れない', [], r.newPids);
	assertEqual('自分の分は、止まった', [10], r.stopped);
})();

await (async () => {
	// 開けない分だけがある (自分の分は 0): 止める対象は無いが、開けない分は報告に残る
	const f = fakeDeps({ mine: () => [], unopenable: () => [77] });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('自分の分が 0 でも、開けない分は報告に残る', [77], r.unopenable);
	assertEqual('開けない分だけのとき、何も止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
})();

await (async () => {
	// 待ちの切り上げは「自分の分の PID が全部消えたら」。待ちの間に新しく起動されたものがあっても止まらない
	let phase = 'before';
	const f = fakeDeps({
		mine: () => (phase === 'before' ? [10, 11] : [20]),
		onClose: () => { phase = 'after'; },
		onKill: () => { phase = 'killed'; },
	});
	const r = await prepare('fm.exe', f.deps, { dryRun: false, graceMs: 3000, verifyMs: 5000, stepMs: 500 });
	assertEqual('集めた PID が消えたら、強制終了を呼ばない', [], f.calls.kill);
	assertTrue('集めた PID が消えたら、待ちを切り上げる (3 秒を使い切らない)', f.calls.slept < 3000 + 5000, 'slept=' + f.calls.slept);
	assertEqual('確かめの間に起動された PID は、残りに数える', [20], r.remaining);
	assertEqual('その PID を「新しい PID」として分けて報告する', [20], r.newPids);
	assertEqual('集めた分は、止めた分に入れる', [10, 11], r.stopped);
})();

// ---- 終了コード (runCli。部品は差し替える) ----
console.log('--- 終了コードと検査の順 ---');

const tmpRoot = path.join(root, 'tmp', 'prepare-test-tests-' + process.pid + '-' + Date.now());
fs.mkdirSync(tmpRoot, { recursive: true });
const iniOk = path.join(tmpRoot, 'ok.ini');
fs.writeFileSync(iniOk, '[allow]\nexe = fm.exe\n');
const iniBad = path.join(tmpRoot, 'bad.ini');
fs.writeFileSync(iniBad, '[allow]\n');
const iniNone = path.join(tmpRoot, 'none.ini');

type DepsArg = Deps | (() => Promise<Deps>);

async function cli(argv: string[], deps?: DepsArg, platform = 'win32'): Promise<{ code: number; out: string; err: string }> {
	let out = '';
	let err = '';
	const code = await runCli(argv, { root, platform, out: (s) => { out += s + '\n'; }, err: (s) => { err += s + '\n'; } }, deps);
	return { code, out, err };
}

const idleDeps = (): { deps: Deps; calls: Calls } => fakeDeps({ mine: () => [] });

await (async () => {
	assertEqual('0 個は 0', 0, (await cli(['fm.exe', '--ini', iniOk], idleDeps().deps)).code);
	assertEqual('ini が無いと 3', 3, (await cli(['fm.exe', '--ini', iniNone], idleDeps().deps)).code);
	assertEqual('許可リストが空だと 3', 3, (await cli(['fm.exe', '--ini', iniBad], idleDeps().deps)).code);
	assertEqual('許可リストに無い名前は 4', 4, (await cli(['other.exe', '--ini', iniOk], idleDeps().deps)).code);
	assertEqual('--ini が tmp/ の外だと 4', 4, (await cli(['fm.exe', '--ini', path.join(root, 'etc', 'x.ini')], idleDeps().deps)).code);
	assertEqual('--ini の tmp/../ の抜けは 4', 4, (await cli(['fm.exe', '--ini', path.join(root, 'tmp', '..', 'etc', 'x.ini')], idleDeps().deps)).code);
	// 検査の順: OS → 引数の形 → ini の読み (3) → 許可の照合 (4)
	assertEqual('ini が無い + 許可外の名前 は 3', 3, (await cli(['other.exe', '--ini', iniNone], idleDeps().deps)).code);
	assertEqual('引数なし + ini が無い は 4', 4, (await cli(['--ini', iniNone], idleDeps().deps)).code);
	assertEqual('Windows 以外 + ini が無い は 4', 4, (await cli(['fm.exe', '--ini', iniNone], idleDeps().deps, 'linux')).code);
	// 許可外の名前を --dry-run と同時に指定しても 4 で、対象は出さない
	const d = await cli(['other.exe', '--dry-run', '--ini', iniOk], idleDeps().deps);
	assertEqual('--dry-run + 許可外の名前 は 4', 4, d.code);
	assertTrue('--dry-run + 許可外の名前は、対象を出さない', !d.out.includes('PID'), d.out);
	// 一部だけ許可リストにある場合は、何も止めない
	const f = fakeDeps({ mine: () => [10] });
	const p = await cli(['fm.exe', 'other.exe', '--ini', iniOk], f.deps);
	assertEqual('一部だけ許可リストにあると 4', 4, p.code);
	assertEqual('一部だけ許可リストにあるときは、何も止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
})();

await (async () => {
	// 残りがあると 5
	const f = fakeDeps({ mine: () => [10] });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('止めたあとに残りがあると 5', 5, r.code);
	assertTrue('残りの PID を出す', r.out.includes('10'), r.out);
	// 内部の失敗は 6 (1 にならない)
	const boom: Deps = {
		list: () => { throw new Error('一覧を取れない'); },
		requestClose: () => 0, forceKill: () => {}, sleep: async () => {},
	};
	const e = await cli(['fm.exe', '--ini', iniOk], boom);
	assertEqual('道具の内部の失敗は 6', 6, e.code);
	assertTrue('何を失敗したかを 1 行で出す', e.err.includes('一覧を取れない'), e.err);
})();

await (async () => {
	// Win32 を読めない: 3 と 4 は、読み込みの前に返る。読み込みの失敗は 6 で、パスを出さない
	let called = 0;
	const factory = async (): Promise<Deps> => { called++; return await realDeps({ arch: 'x64', loadNative: async () => { throw Object.assign(new Error('Cannot find package at D:/dummy/secret'), { code: 'ERR_MODULE_NOT_FOUND' }); } }); };
	assertEqual('ini が無い (3) のとき、Win32 を読まずに返る', 3, (await cli(['fm.exe', '--ini', iniNone], factory)).code);
	assertEqual('許可外の名前 (4) のとき、Win32 を読まずに返る', 4, (await cli(['other.exe', '--ini', iniOk], factory)).code);
	assertEqual('引数の誤り (4) のとき、Win32 を読まずに返る', 4, (await cli(['--ini', iniOk], factory)).code);
	assertEqual('3 と 4 の返りでは、Win32 を読む部品を作っていない', 0, called);
	const r = await cli(['fm.exe', '--ini', iniOk], factory);
	assertEqual('Win32 を読めないと 6', 6, r.code);
	assertTrue('6 のメッセージは、例外の code を出し、パスを出さない', r.err.includes('ERR_MODULE_NOT_FOUND') && !r.err.includes('D:/dummy'), r.err);
	assertTrue('6 のメッセージは、対処 (bun か npm install) を案内する', r.err.includes('npm install'), r.err);
	// 位置がずれた表 (自分の項目のセッションが、トークンの値と違う) → realDeps の throw → runCli まで通って 6
	const shifted = makeNative([], { tokenSession: 7 });
	const sr = await cli(['fm.exe', '--ini', iniOk], () => realDeps({ arch: 'x64', loadNative: async () => shifted.native }));
	assertEqual('自己検査の失敗は、runCli で 6', 6, sr.code);
	assertTrue('自己検査の失敗の文を出す', sr.err.includes('位置が、この Windows と合わない'), sr.err);
})();

// ---- --json の形 ----
await (async () => {
	let mine = [10];
	const f = fakeDeps({ mine: () => mine, others: () => [99], onClose: () => { mine = []; } });
	const r = await cli(['fm.exe', '--json', '--ini', iniOk], f.deps);
	let j: any = null;
	try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
	assertTrue('--json は JSON を出す', j !== null, r.out);
	assertEqual('--json の results[0] の項目 (開けない分を含む)', { name: 'fm.exe', found: [10], stopped: [10], remaining: [], others: 1, unopenable: [], newPids: [] }, j?.results?.[0]);
	assertEqual('--json の ok', true, j?.ok);
})();

// ---- 自分のユーザで見つからないとき ・ 途中の失敗 ・ 新しい PID ・ 開けない分 ・ --dry-run ----
const iniTwo = path.join(tmpRoot, 'two.ini');
fs.writeFileSync(iniTwo, '[allow]\nexe = fm.exe\nexe = b.exe\n');

await (async () => {
	// 自分のユーザで 0 件で、別のユーザの分だけある: 0 のまま、警告を出す (決定 306-A: 文言は「別のユーザの分だけある (止めない)」だけ)
	const f = fakeDeps({ mine: () => [], others: () => [99] });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('別のユーザの分だけのときは 0', 0, r.code);
	assertTrue('別のユーザの分だけのときは、警告を出す', r.err.includes('[警告]') && r.err.includes('1 件') && r.err.includes('別のユーザの分だけ'), r.err);
	assertTrue('警告の文言に、ユーザの絞り込みの名前 (USERDOMAIN ・ USERNAME) を出さない', !r.err.includes('USERDOMAIN') && !r.err.includes('USERNAME'), r.err);
	assertEqual('別のユーザの分は止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	// 何も無いときは、警告を出さない
	const z = await cli(['fm.exe', '--ini', iniOk], idleDeps().deps);
	assertTrue('何も無いときは、警告を出さない', !z.err.includes('[警告]'), z.err);
})();

await (async () => {
	// 307-A: 開けない分があると 5 (止められない残り)。[警告] は出さない (開けない分が 0 件で別のユーザの分だけのときだけ警告)
	const f = fakeDeps({ mine: () => [], others: () => [99], unopenable: () => [77] });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('開けない分があると 5', 5, r.code);
	assertTrue('開けない分の PID を、報告に出す', r.out.includes('開けない分') && r.out.includes('77'), r.out);
	assertTrue('開けない分があるときは、[警告] を出さない', !r.err.includes('[警告]'), r.err);
	assertEqual('開けない分は止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	const j = await cli(['fm.exe', '--json', '--ini', iniOk], fakeDeps({ mine: () => [], unopenable: () => [77] }).deps);
	let jj: any = null;
	try { jj = JSON.parse(j.out); } catch { /* 下で NG にする */ }
	assertEqual('--json に、開けない分の PID が出る。ok は false', { ok: false, unopenable: [77] }, { ok: jj?.ok, unopenable: jj?.results?.[0]?.unopenable });
})();

await (async () => {
	// (a) --dry-run: 開けない分があっても 0。報告に「本番なら終了コード 5 になる」を 1 行出す
	const f = fakeDeps({ mine: () => [10], unopenable: () => [77] });
	const r = await cli(['fm.exe', '--dry-run', '--ini', iniOk], f.deps);
	assertEqual('--dry-run は、開けない分があっても 0', 0, r.code);
	assertTrue('--dry-run の報告に、「本番なら終了コード 5 になる」を出す', r.out.includes('本番なら終了コード 5'), r.out);
	assertEqual('--dry-run は、止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	const j = await cli(['fm.exe', '--dry-run', '--json', '--ini', iniOk], fakeDeps({ mine: () => [10], unopenable: () => [77] }).deps);
	let jj: any = null;
	try { jj = JSON.parse(j.out); } catch { /* 下で NG にする */ }
	assertEqual('--dry-run の --json に、本番の終了コードの印 (wouldExit: 5) が出る。ok は true', { ok: true, wouldExit: 5 }, { ok: jj?.ok, wouldExit: jj?.wouldExit });
	// 開けない分が無ければ、印を出さない
	const n = await cli(['fm.exe', '--dry-run', '--ini', iniOk], fakeDeps({ mine: () => [10] }).deps);
	assertTrue('開けない分が無い --dry-run は、「本番なら 5」を出さない', !n.out.includes('本番なら'), n.out);
})();

await (async () => {
	// 2 つめの名前で内部の失敗: 1 つめを止めた報告は出し、6 で終える
	let mine = [10];
	const d: Deps = {
		list: (n) => { if (n === 'b.exe') { throw new Error('一覧を取れない'); } return { mine, others: [], unopenable: [] }; },
		requestClose: () => { mine = []; return 1; }, forceKill: () => {}, sleep: async () => {},
	};
	const r = await cli(['fm.exe', 'b.exe', '--ini', iniTwo], d);
	assertEqual('途中の名前の内部の失敗は 6', 6, r.code);
	assertTrue('それまでに止めた分の報告を出す', r.out.includes('fm.exe') && r.out.includes('10'), r.out);
	assertTrue('失敗の文を出す', r.err.includes('一覧を取れない'), r.err);
})();

await (async () => {
	// 確かめの間に新しく起動されたものが残る: 5。「新しく起動された」と分けて報告する
	let mine = [10];
	const f = fakeDeps({ mine: () => mine, onClose: () => { mine = [20]; } });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('確かめの間に新しく起動されたものが残ると 5', 5, r.code);
	assertTrue('新しい PID を、分けて報告する', r.out.includes('新しく起動された') && r.out.includes('20'), r.out);
})();

// ---- 実プロセス (ping.exe のコピー) ----
console.log('--- 実プロセス ---');

const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const pingSrc = path.join(system32, 'ping.exe');
const dummyName = 'prepare-test-dummy-' + process.pid + '-' + Date.now() + '.exe';
const dummy = path.join(tmpRoot, dummyName);
const iniDummy = path.join(tmpRoot, 'dummy.ini');
const started: number[] = [];

/** 試験が数えるのにも、道具と同じ Win32 の表を使う (tasklist を呼ぶと、遅い環境で試験も遅くなる) */
let realD: Deps | null = null;
try { realD = await realDeps(); } catch (e) { ng('実機の Win32 の部品を作れる (arch ・ koffi ・ 自己検査)', e instanceof Error ? e.message : String(e)); }

function liveCount(name: string): number {
	if (realD === null) { return -1; }
	const l = realD.list(name);
	return l.mine.length + l.others.length + l.unopenable.length;
}

function startDummy(): void {
	// 止めないと残る長さ (60 回 ≒ 1 分)
	const c = spawn(dummy, ['-n', '60', '127.0.0.1'], { stdio: 'ignore', detached: true, windowsHide: true });
	c.unref();
	if (c.pid) { started.push(c.pid); }
}

async function waitCount(name: string, n: number, ms: number): Promise<void> {
	const end = Date.now() + ms;
	while (Date.now() < end && liveCount(name) !== n) { await new Promise((r) => setTimeout(r, 100)); }
}

function runTool(args: string[]): { code: number; out: string; err: string; ms: number } {
	const t = performance.now();
	const r = spawnSync(process.argv[0], [tool, ...args], { encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '', ms: performance.now() - t };
}

try {
	fs.copyFileSync(pingSrc, dummy);
	fs.writeFileSync(iniDummy, '[allow]\nexe = ' + dummyName + '\n');

	// 起動していない名前: 0 で終わる
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		assertEqual('起動していない名前は 0', 0, r.code);
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertEqual('一覧が空のとき、見つけた PID が 0 件', [], j?.results?.[0]?.found);
	}

	// 実機の表: 自分の PID ・ PID 4 ・ 試験が起動したコピーの PID が、一覧に居る (包含。件数の一致は見ない)
	startDummy();
	await waitCount(dummyName, 1, 5000);
	{
		let entries: ProcEntry[] = [];
		try { entries = readRealTable(); } catch (e) { ng('実機の表を読める', e instanceof Error ? e.message : String(e)); }
		const me = entries.find((x) => x.pid === process.pid);
		const sys = entries.find((x) => x.pid === 4);
		const dm = entries.find((x) => x.pid === started[0]);
		assertTrue('実機の表に、自分の PID が居る', me !== undefined, 'entries=' + entries.length);
		assertTrue('実機の表に、PID 4 (System) が居る', sys !== undefined, 'entries=' + entries.length);
		assertEqual('実機の表に、試験が起動したコピーの PID が、そのコピーの名前で居る', dummyName.toLowerCase(), dm?.name.toLowerCase());
		// 位置の確認: 自分の PID のセッション番号が、自分のトークンから取った値と一致する
		let tokenSession: number | null = null;
		try { tokenSession = (await ownIdentityReal()).sessionId; } catch (e) { ng('自分のトークンからセッション番号を取れる', e instanceof Error ? e.message : String(e)); }
		assertEqual('自分の PID のセッション番号が、トークンから取った値と一致する (構造体の位置が合う)', tokenSession, me?.sessionId);
		assertEqual('PID 4 (System) は、session 0', 0, sys?.sessionId);
		assertEqual('自分が起動したコピーは、自分と同じセッション', tokenSession, dm?.sessionId);
	}

	// --dry-run: 止めない
	startDummy();
	await waitCount(dummyName, 2, 5000);
	assertEqual('試験の準備: 2 つ起動している', 2, liveCount(dummyName));
	{
		const r = runTool([dummyName, '--dry-run', '--ini', iniDummy]);
		assertEqual('--dry-run は 0', 0, r.code);
		assertEqual('--dry-run は、止めない', 2, liveCount(dummyName));
	}

	// 実際に止める: 2 つ同時に、全部止まる。窓を持たない exe は、3 秒待たずに止まる (305-A)。時間も測る
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		assertEqual('実際に止めると 0', 0, r.code);
		assertEqual('2 つとも止まる', 0, liveCount(dummyName));
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertEqual('止めた PID に、起動した 2 つが全部入る (強制終了の経路でも「止めた」に入る)', [...started].sort((x, y) => x - y), [...(j?.results?.[0]?.stopped ?? [])].sort((x: number, y: number) => x - y));
		assertTrue('窓を持たない 2 つを止めるのが、10 秒以内 (tasklist の版は、遅い環境で 40 秒かかった)。実測 ' + Math.round(r.ms) + ' ms', r.ms < 10000, 'ms=' + r.ms);
		assertTrue('窓を持たない exe は、閉じる要求のあとの 3 秒待ちを省く (止めるのが 3 秒未満)。実測 ' + Math.round(r.ms) + ' ms', r.ms < 3000, 'ms=' + r.ms);
	}

	// 入口 (bin/prepare-test.cmd) を通す: 中身の終了コードがそのまま返り、引数がそのまま渡る
	{
		const binCmd = path.join(root, 'bin', 'prepare-test.cmd');
		const e1 = spawnSync('cmd.exe', ['/d', '/c', binCmd], { encoding: 'utf8', timeout: 60000 });
		assertEqual('入口 (cmd): 引数なしは 4 (中身の終了コードが返る)', 4, e1.status);
		const e2 = spawnSync('cmd.exe', ['/d', '/c', binCmd, dummyName, '--dry-run', '--json', '--ini', iniDummy], { encoding: 'utf8', timeout: 60000 });
		let j: any = null;
		try { j = JSON.parse(e2.stdout ?? ''); } catch { /* 下で NG にする */ }
		assertEqual('入口 (cmd): 引数がそのまま渡る', { code: 0, name: dummyName }, { code: e2.status, name: j?.results?.[0]?.name });
	}

	// 許可リストに無い名前は、起動中でも止めない
	startDummy();
	await waitCount(dummyName, 1, 5000);
	{
		const other = 'prepare-test-other-' + process.pid + '.exe';
		const r = runTool([other, '--ini', iniDummy]);
		assertEqual('許可リストに無い名前は 4', 4, r.code);
		assertEqual('許可リストに無い名前では、起動中のものを止めない', 1, liveCount(dummyName));
	}

	// 名前が違うと止めない (③): 許可リストにある別の名前を渡しても、起動中のコピーは止まらない
	{
		const other = 'prepare-test-other2-' + process.pid + '.exe';
		const iniOther = path.join(tmpRoot, 'other.ini');
		fs.writeFileSync(iniOther, '[allow]\nexe = ' + other + '\n');
		const r = runTool([other, '--ini', iniOther]);
		assertEqual('起動していない別の名前は 0', 0, r.code);
		assertEqual('別の名前を渡しても、起動中のコピーは止まらない', 1, liveCount(dummyName));
	}

	// --json (実プロセス)
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertTrue('実プロセスの --json が読める', j !== null, r.out);
		assertEqual('実プロセスの --json: 1 つ止めた', 1, j?.results?.[0]?.stopped?.length);
		assertEqual('実プロセスの --json: 開けない分は無い', [], j?.results?.[0]?.unopenable);
	}
} finally {
	// 後始末の前に、試験が起動したものが残っていないかを数える (後始末で止める前の値を見る)
	assertEqual('試験の後に、試験が起動したプロセスが残っていない (後始末の前に数えた値)', 0, liveCount(dummyName));
	// 後始末: 残っていれば止め、0 個になるまで集め直してから、コピーと一時の置き場を消す
	for (const pid of started) { try { process.kill(pid); } catch { /* 既に無い */ } }
	await waitCount(dummyName, 0, 3000);
}

// ---- 窓へ閉じる要求 (WM_CLOSE) の実機: 窓を出す exe (powershell.exe のコピー) を、閉じる要求で穏やかに閉じる ----
console.log('--- 窓を閉じる経路 (実機) ---');
{
	const psSrc = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
	const winName = 'prepare-test-window-' + process.pid + '-' + Date.now() + '.exe';
	const winExe = path.join(tmpRoot, winName);
	const marker = path.join(tmpRoot, 'closed.txt');
	const script = path.join(tmpRoot, 'window.ps1');
	const iniWin = path.join(tmpRoot, 'window.ini');
	let winPid = 0;
	try {
		fs.copyFileSync(psSrc, winExe);
		fs.writeFileSync(iniWin, '[allow]\nexe = ' + winName + '\n');
		// 利用者の画面に出さない: 透明 ・ 画面の外 ・ タスクバーに出さない。閉じる要求 (FormClosing) が来たら、印のファイルを書く
		fs.writeFileSync(script, [
			'Add-Type -AssemblyName System.Windows.Forms',
			'$f = New-Object System.Windows.Forms.Form',
			'$f.ShowInTaskbar = $false',
			'$f.StartPosition = "Manual"',
			'$f.Location = New-Object System.Drawing.Point(-32000, -32000)',
			'$f.Opacity = 0',
			'$f.Add_FormClosing({ Set-Content -LiteralPath $env:PT_MARKER -Value "closed" })',
			'[void]$f.ShowDialog()',
		].join('\r\n'));
		const c = spawn(winExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: 'ignore', detached: true, windowsHide: false, env: { ...process.env, PT_MARKER: marker } });
		c.unref();
		winPid = c.pid ?? 0;
		// 窓が出るまで待つ (最上位の窓を、PID で数える)
		const native = await loadNative();
		const countWindows = (): number => {
			let n = 0;
			let w: Handle | null = null;
			for (let i = 0; i < 20000; i++) {
				w = native.nextTopWindow(w);
				if (w === null) { break; }
				if (native.windowPid(w) === winPid) { n++; }
			}
			return n;
		};
		const end = Date.now() + 15000;
		while (Date.now() < end && countWindows() === 0) { await new Promise((r) => setTimeout(r, 200)); }
		if (countWindows() === 0) {
			console.log('  [見られない] 窓を出す exe (powershell.exe のコピー) の窓が出なかったので、窓を閉じる経路は、この環境では試験できない (計画の「試験で見られない部分」)');
		} else {
			const r = runTool([winName, '--json', '--ini', iniWin]);
			assertEqual('窓を持つ exe を、窓を閉じる要求で止める (終了コード 0)', 0, r.code);
			assertTrue('閉じる要求 (WM_CLOSE) が、窓に届いた (FormClosing の印がある。強制終了だけなら、印は無い)', fs.existsSync(marker), r.out + r.err);
			let j: any = null;
			try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
			assertEqual('止めた PID に、窓を持つ exe の PID が入る', [winPid], j?.results?.[0]?.stopped ?? []);
		}
	} finally {
		if (winPid > 0) { try { process.kill(winPid); } catch { /* 既に無い */ } }
	}
}

try {
	fs.rmSync(tmpRoot, { recursive: true, force: true });
} catch (e) {
	ng('試験の一時の置き場を消せない (試験の置き場が tmp/ に残った)', e instanceof Error ? e.message : String(e));
}

/** 実機の、自分のトークンから取ったセッション番号 */
async function ownIdentityReal(): Promise<{ sessionId: number }> {
	return ownIdentity(await loadNative());
}

console.log('');
if (fail === 0) {
	console.log('=== ' + pass + ' 件すべて成功 ===');
	process.exit(0);
} else {
	console.log('=== ' + fail + ' 件失敗（成功 ' + pass + ' 件）===');
	process.exit(1);
}
