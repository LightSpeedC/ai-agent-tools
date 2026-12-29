/*
	office のテスト (課題 i261218-01)。Rust 版の exe だけを試す (TypeScript 版は無い)。
	OFFICE_TEST_TARGET に exe を渡せる。渡さなければ src/office-rs/target/release/office.exe。
	試料 (fixtures/office) は Office の COM で作った。本文は「Excel / PowerPoint + テスト本文 こんにちは世界 ABC123」。
	doc は、試料を作れていない (Word の COM が保存で止まる) ため、試験に入っていない。
*/

import './test-mark.ts';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const target = process.env.OFFICE_TEST_TARGET || path.join(root, 'src', 'office-rs', 'target', 'release', 'office.exe');
const fx = (name: string): string => path.join(here, 'fixtures', 'office', name);

let pass = 0;
let fail = 0;
function ok(name: string): void { pass++; console.log('  [OK] ' + name); }
function ng(name: string, detail: string): void { fail++; console.log('  [NG] ' + name + '  ' + detail); }
function eq(name: string, expected: unknown, actual: unknown): void {
	if (expected === actual) ok(name); else ng(name, '期待 ' + JSON.stringify(expected) + ' / 実際 ' + JSON.stringify(actual));
}
function has(name: string, text: string, part: string): void {
	if (text.includes(part)) ok(name); else ng(name, JSON.stringify(part) + ' が出力に無い: ' + JSON.stringify(text.slice(0, 200)));
}

/** 固まったときにスイート全体が止まらないよう、上限を付ける (共通ルール「試験には時間の上限を付ける」) */
function run(args: string[], opt: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): { code: number; out: string; err: string; ms: number } {
	const t0 = Date.now();
	const r = spawnSync(target, args, { encoding: 'utf8', timeout: 90000, killSignal: 'SIGKILL', cwd: opt.cwd, env: opt.env });
	if (r.error || r.signal) console.log('  [!] 実行の異常: ' + (r.error?.message ?? '') + ' ' + (r.signal ?? ''));
	return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '', ms: Date.now() - t0 };
}

if (!fs.existsSync(target)) {
	console.log('[NG] office.exe が無い: tools/20_build/build-office-rs.cmd で作ってください');
	process.exit(1);
}

// 各形式で、日本語と英数字が化けずに出る (旧形式 xls・ppt は IFilter の初期化の旗が 0 のときだけ読める)
for (const f of ['sample.xls', 'sample.xlsx', 'sample.ppt', 'sample.pptx', 'sample.pdf']) {
	const r = run([fx(f)]);
	eq(f + ': 終了コード 0', 0, r.code);
	has(f + ': 日本語が出る', r.out, 'テスト本文 こんにちは世界');
	has(f + ': 英数字が出る', r.out, 'ABC123');
}
// doc: 試料は file-manager の試験用の doc (英字だけの本文 2 段落。この試料は Word の COM を使わずに手に入れた)。日本語の doc は、下の sample-jp.doc
const doc = run([fx('sample.doc')]);
eq('sample.doc: 終了コード 0', 0, doc.code);
has('sample.doc: 1 段落目が出る', doc.out, 'doc paragraph');
has('sample.doc: 2 段落目が出る', doc.out, 'second paragraph');
// 日本語の doc: IFilter が段落の先頭の日本語を空で返す (実測 12/19)。.doc で空のチャンクがあれば Word COM で読み直す
const jp = run([fx('sample-jp.doc')]);
eq('日本語 doc: 終了コード 0 (Word で補う)', 0, jp.code);
has('日本語 doc: 2 段落目の先頭が出る', jp.out, '本文です。こんにちは世界。漢字とひらがなとカタカナ、');
has('日本語 doc: 3 段落目の先頭が出る', jp.out, '二つ目の段落');
has('日本語 doc: 英数字が出る', jp.out, 'ABC123');
eq('日本語 doc: Word を使ったことは、標準エラーに出さない', '', jp.err);
// Word が使えないとき (OFFICE_TEST_NO_WORD は試験用の切り替え): IFilter の分だけ出し、欠けた疑いを理由に書いて 1 で終える
const jpNoWord = run([fx('sample-jp.doc')], { env: { ...process.env, OFFICE_TEST_NO_WORD: '1' } });
eq('日本語 doc: Word が使えないと終了コード 1', 1, jpNoWord.code);
has('日本語 doc: Word が使えないと、IFilter の分は出る', jpNoWord.out, '吾輩は猫である');
has('日本語 doc: Word が使えない理由と欠けた疑いが出る', jpNoWord.err, '本文が欠けている');
// 英字だけの doc は、空のチャンクが無く、Word を使わない (Word が使えなくても 0 で読める)
const docNoWord = run([fx('sample.doc')], { env: { ...process.env, OFFICE_TEST_NO_WORD: '1' } });
eq('英字の doc: Word が使えなくても終了コード 0', 0, docNoWord.code);
has('xls: シート名と数値が出る', run([fx('sample.xls')]).out, '12345');
has('ppt: 見出しの語が出る', run([fx('sample.ppt')]).out, 'PowerPoint');

// 複数のファイルは、前に「=== パス ===」の行を出す。1 つのときは出さない
const two = run([fx('sample.xls'), fx('sample.pptx')]);
has('2 ファイル: 見出しの行 (xls)', two.out, '=== ' + fx('sample.xls') + ' ===');
has('2 ファイル: 見出しの行 (pptx)', two.out, '=== ' + fx('sample.pptx') + ' ===');
eq('1 ファイル: 見出しの行を出さない', false, run([fx('sample.xls')]).out.includes('==='));

// 読めないものがあっても、ほかは読む。終了コードは 1。理由は標準エラー出力へ
const mixed = run([fx('nothing.doc'), fx('sample.xlsx')]);
eq('無いファイルが混じる: 終了コード 1', 1, mixed.code);
has('無いファイルが混じる: ほかは読める', mixed.out, 'こんにちは世界');
has('無いファイルが混じる: 理由が標準エラーに出る', mixed.err, 'ファイルが無い');

// 出力の形: 改行は LF だけ (CR を含まない)、末尾は改行、見出しは先頭
const one = run([fx('sample.xlsx')]);
eq('出力に CR を含まない', false, one.out.includes('\r'));
eq('出力は改行で終わる', true, one.out.endsWith('\n'));
eq('2 ファイル: 先頭が 1 つ目の見出し', true, two.out.startsWith('=== ' + fx('sample.xls') + ' ===\n'));
eq('2 ファイル: 2 つ目の見出しの前は改行', true, two.out.includes('\n=== ' + fx('sample.pptx') + ' ===\n'));

const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP || '.'), 'office-test-'));
try {
	// 壊れたファイル (拡張子だけ xlsx の中身が文字) は、落ちずに理由を返す。理由の語まで確かめる
	const broken = path.join(dir, 'broken.xlsx');
	fs.writeFileSync(broken, 'これは xlsx ではない');
	const b = run([broken]);
	eq('壊れたファイル: 終了コード 1', 1, b.code);
	eq('壊れたファイル: 標準出力は空', '', b.out.trim());
	has('壊れたファイル: 理由 (IFilter) が標準エラーに出る', b.err, 'IFilter');

	// 空のファイルは「文字が取れなかった」で、終了コード 1
	const empty = path.join(dir, 'empty.xlsx');
	fs.writeFileSync(empty, '');
	eq('空のファイル: 終了コード 1', 1, run([empty]).code);

	// フォルダはファイルではない
	has('フォルダ: 理由が出る', run([dir]).err, 'ファイルではない');

	// 相対パス・-- で始まる名前 (-- の後ろはファイルとして扱う)
	fs.copyFileSync(fx('sample.xlsx'), path.join(dir, '--odd name.xlsx'));
	const rel = run(['--', '--odd name.xlsx'], { cwd: dir });
	eq('-- で始まる・空白を含む相対パス: 終了コード 0', 0, rel.code);
	has('-- で始まる・空白を含む相対パス: 読める', rel.out, 'こんにちは世界');
	eq('-- を付けないと、-- で始まる名前は誤り (2)', 2, run(['--odd name.xlsx'], { cwd: dir }).code);

	// 固まった読みは、--timeout で打ち切り、理由を返す。ほかのファイルは読む (OFFICE_TEST_HANG は試験用の切り替え)
	const hang = run(['--timeout', '1', fx('sample.xlsx')], { env: { ...process.env, OFFICE_TEST_HANG: '1' } });
	eq('固まった読み: 終了コード 1', 1, hang.code);
	has('固まった読み: 理由に「応えない」', hang.err, '応えない');
	eq('固まった読み: 上限の近くで打ち切る (20 秒未満)', true, hang.ms < 20000);

	// pdftotext が無い (PATH が空) 環境では、理由を返し、ほかの形式は読める
	const noPath = run([fx('sample.pdf'), fx('sample.xlsx')], { env: { ...process.env, PATH: dir, Path: dir } });
	eq('pdftotext が無い: 終了コード 1', 1, noPath.code);
	has('pdftotext が無い: 理由', noPath.err, 'pdftotext が見つからない');
	has('pdftotext が無い: ほかの形式は読める', noPath.out, 'こんにちは世界');

	// 壊れた pdf は、落ちずに理由を返す
	const badPdf = path.join(dir, 'bad.pdf');
	fs.writeFileSync(badPdf, 'これは pdf ではない');
	const bp = run([badPdf]);
	eq('壊れた pdf: 終了コード 1', 1, bp.code);
	has('壊れた pdf: 理由', bp.err, 'pdftotext');
} finally {
	fs.rmSync(dir, { recursive: true, force: true });
}

// 使い方の誤り: 終了コード 2
eq('引数なし: 終了コード 2', 2, run([]).code);
eq('知らないオプション: 終了コード 2', 2, run(['--nothing', fx('sample.xls')]).code);
eq('--timeout に 0: 終了コード 2', 2, run(['--timeout', '0', fx('sample.xls')]).code);
eq('--timeout を付けても読める', 0, run(['--timeout', '30', fx('sample.xlsx')]).code);
eq('--timeout が数字でない: 終了コード 2', 2, run(['--timeout', 'abc', fx('sample.xls')]).code);
eq('--timeout の値が無い: 終了コード 2', 2, run([fx('sample.xls'), '--timeout']).code);
has('--help: 使い方が出る', run(['--help']).out, '使い方: office');

console.log(`\n${pass} OK / ${fail} NG`);
process.exit(fail > 0 ? 1 : 0);
