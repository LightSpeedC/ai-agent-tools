/*
	issue（課題管理ツール）のフェーズ 1 のテスト: 課題ファイルの読み込みと `issue check`。
	計画は p261103-01、仕様は notes/50_spec/課題ファイルの形と検査.html。

	状態は state キーではなく、置いてあるフォルダ (todo / doing / done / archived) で持つ (計画の 126-A)。
	期待値は、仕様から先に手で書いた（実装の出力から作っていない）。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作る。

	人を表す値は example.com のような仮の値にする（共通ルール「テストのルール」）。
*/
import './test-mark.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { issueInProcess } from './issue-in-process.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');
/** 番号の予約の置き場。本物 (ホームの下) に書かないよう、毎回空にして使う (i261227-01) */
const numbers = path.join(work, '_numbers');
fs.rmSync(numbers, { recursive: true, force: true });

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

function fwd(p: string): string {
	return p.split('\\').join('/');
}

// ---- 材料 ----

const ProjectIdText = 'schema: 1\nproject_id: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\n';
/** project-uuid.txt (schema 2)。project_id はプロジェクトのフォルダ名 (計画 p261109-01 の 207-A ・ 208-A) */
const uuidText = (name: string): string => `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`;
const Items = 'notes/40_issues/items/';
const Todo = Items + 'todo/';
const Doing = Items + 'doing/';
const Done = Items + 'done/';
const Archived = Items + 'archived/';

/** メタ情報の既定の並び（仕様のキー項目の表の順。state は持たない） */
const KeyOrder = ['schema', 'id', 'title', 'group', 'created', 'from', 'confirmed', 'refs', 'version', 'released', 'kind', 'note'];
const Defaults: Record<string, string> = {
	schema: '1', id: 'i261103-01', title: 'li の中の表を、表のまま出す', group: 'html2md', created: '2026-11-03',
};

/**
 * 課題ファイルの中身を作る。over の値が null ならそのキーを省く。
 * 既定のキーは仕様の順に並べ、知らないキーは最後に足す。
 */
function issueText(over: Record<string, string | null> = {}, body: string = '\n本文\n\n## やること\n- [済] 本文の確認\n'): string {   // 既定の本文は書き方の検査 (form-todo-missing。i261212-01) に当たらない形
	const all: Record<string, string | null> = { ...Defaults, ...over };
	const keys = [...KeyOrder.filter((k) => k in all), ...Object.keys(all).filter((k) => !KeyOrder.includes(k))];
	const lines = keys.filter((k) => all[k] !== null).map((k) => k + ': ' + all[k]);
	return '---\n' + lines.join('\n') + '\n---\n' + body;
}

/** 課題 1 件の標準のファイル名 (todo/ の中) */
const Name1 = Todo + 'i261103-01-li内の表.md';

function mkProject(name: string, files: Record<string, string>): string {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	for (const [rel, text] of Object.entries(files)) {
		const full = path.join(dir, rel);
		fs.mkdirSync(path.dirname(full), { recursive: true });
		fs.writeFileSync(full, text);
	}
	return dir;
}

/** project-uuid.txt を持つ標準のプロジェクト。files が上書き・追加される */
function std(name: string, files: Record<string, string> = {}): string {
	return mkProject(name, { [Items + 'project-uuid.txt']: uuidText(name), ...files });
}

type Result = { code: number; out: string; err: string };

function run(args: string[], cwd: string): Result {
	return issueInProcess(work, args, cwd, { ...process.env, AI_AGENT_TOOLS_NUMBERS_DIR: numbers });
}

/** 子で起こす。作業フォルダが置き場の外か、親をたどると本物の課題に当たるので、同じプロセスでは呼ばないもの */
function runChild(args: string[], cwd: string): Result {
	const r = spawnSync(process.execPath, [main, ...args], { cwd, env: { ...process.env, AI_AGENT_TOOLS_NUMBERS_DIR: numbers }, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

function checkRun(dir: string, extra: string[] = []): Result {
	return run(['check', '--root', dir, ...extra], dir);
}

/** 印で始まり、語を全部含む行があること。語を出力の全体から別々に探すと、集計の行など、別の行の同じ語に当たる (i261231-01) */
function hasLine(out: string, mark: string, ...words: string[]): boolean {
	return out.split('\n').some((l) => l.startsWith(mark + ' ') && words.every((w) => l.includes(w)));
}

/** エラーで止まり、指定の種別が (file を渡せば、そのファイルの指摘として) 出ていること */
function errorWith(r: Result, code: string, file: string = ''): boolean {
	return r.code === 1 && hasLine(r.out, '[NG]', '[' + code + ']', file);
}

/** エラーは無く、警告に指定の種別が出ていること */
function warnWith(r: Result, code: string): boolean {
	return r.code === 0 && hasLine(r.out, '[警告]', '[' + code + ']');
}

// ---- ケース ----

console.log('--- 正しいプロジェクト');
{
	const dir = std('ok-one', { [Name1]: issueText() });
	const r = checkRun(dir);
	check('正しい課題 1 件 (todo/) は、終了コード 0 で「問題なし」', r.code === 0 && r.out.includes('[OK] 課題 1 件 (未 1 件 ・ 着手 0 件 ・ 済 0 件 ・ archived 0 件)。問題なし'), r.out);
	check('出力に絶対パスを出さない', !r.out.includes(dir) && !r.out.includes(fwd(dir)), r.out);
}
{
	const dir = std('ok-empty');
	const r = checkRun(dir);
	check('課題が 0 件でも、project-uuid.txt があれば終了コード 0', r.code === 0 && r.out.includes('課題 0 件'), r.out);
}
{
	const dir = std('ok-colon', { [Name1]: issueText({ title: '直す: 表の中の # と : の扱い #1737' }) });
	check('題に ": " や "#" を含んでも読める (最初の ": " で分けるだけで、コメントは無い)', checkRun(dir).code === 0);
}
{
	const dir = std('ok-36', { [Todo + 'i261103-0L-大文字のエル.md']: issueText({ id: 'i261103-0L' }) });
	check('連番の 36 進数で、l は大文字の L (0L) なら読める', checkRun(dir).code === 0);
}
{
	const dir = std('ok-doing', { [Doing + 'i261103-01-着手中.md']: issueText() });
	const r = checkRun(dir);
	check('doing/ の課題は読める (着手として数える)', r.code === 0 && r.out.includes('未 0 件 ・ 着手 1 件'), r.out);
}
{
	const dir = std('ok-done', {
		[Done + 'i261103-01-済.md']: issueText({ from: 'project-a #1', confirmed: 'true' }, '\n本文\n\n## やること\n- [済] a\n- [済] b\n'),
	});
	const r = checkRun(dir);
	check('done/ で、やることが全部済で、報告元の確認が true なら読める (済として数える)', r.code === 0 && r.out.includes('済 1 件'), r.out);
}
{
	const dir = std('ok-archived', { [Archived + 'i261103-01-old.md']: issueText({ group: 'less' }) });
	const r = checkRun(dir);
	check('archived/ の課題は読める (archived として数える)', r.code === 0 && r.out.includes('課題 1 件 (未 0 件 ・ 着手 0 件 ・ 済 0 件 ・ archived 1 件)'), r.out);
}
{
	const dir = std('ok-counts', {
		[Todo + 'i261103-01-a.md']: issueText({ id: 'i261103-01' }),
		[Doing + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }),
		[Doing + 'i261103-03-c.md']: issueText({ id: 'i261103-03' }),
		[Done + 'i261103-04-d.md']: issueText({ id: 'i261103-04' }),
		[Archived + 'i261103-05-e.md']: issueText({ id: 'i261103-05' }),
	});
	const r = checkRun(dir);
	check('4 つのフォルダの件数を、それぞれ数える (未 1 ・ 着手 2 ・ 済 1 ・ archived 1)', r.code === 0 && r.out.includes('課題 5 件 (未 1 件 ・ 着手 2 件 ・ 済 1 件 ・ archived 1 件)'), r.out);
}

console.log('--- project-id.txt');
{
	const dir = mkProject('pid-missing', { [Name1]: issueText() });
	check('project-uuid.txt も project-id.txt も無ければエラー (project-uuid)', errorWith(checkRun(dir), 'project-uuid', 'project-uuid.txt'));
}
{
	const dir = mkProject('puid-bad', { [Items + 'project-uuid.txt']: 'schema: 2\nproject_uuid: ZZZ\nproject_id: puid-bad\n' });
	check('project_uuid が小文字 32 桁の 16 進数でなければエラー', errorWith(checkRun(dir), 'project-uuid'));
}
{
	const dir = mkProject('puid-schema', { [Items + 'project-uuid.txt']: 'schema: 1\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: puid-schema\n' });
	check('project-uuid.txt の schema が 2 でなければエラー', errorWith(checkRun(dir), 'project-uuid'));
}
{
	const dir = mkProject('puid-noid', { [Items + 'project-uuid.txt']: 'schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\n' });
	check('project_id (フォルダ名) が無ければエラー', errorWith(checkRun(dir), 'project-uuid'));
}
{
	const dir = mkProject('puid-both', { [Items + 'project-uuid.txt']: uuidText('puid-both'), [Items + 'project-id.txt']: ProjectIdText });
	const r = checkRun(dir);
	check('project-uuid.txt があるのに古い project-id.txt も残っていれば、警告 (エラーにしない)', r.code === 0 && hasLine(r.out, '[警告]', 'project-id.txt [project-uuid]'), r.out);
}
{
	const dir = mkProject('pid-bad', { [Items + 'project-id.txt']: 'schema: 1\nproject_id: ZZZ\n' });
	check('project_id が小文字 32 桁の 16 進数でなければエラー', errorWith(checkRun(dir), 'project-id'));
}
{
	const dir = mkProject('pid-upper', { [Items + 'project-id.txt']: 'schema: 1\nproject_id: 7B0C4E1A9F3D4A62B8D51C2E6F90A3B7\n' });
	check('project_id が大文字の 16 進数ならエラー (小文字だけ)', errorWith(checkRun(dir), 'project-id'));
}
{
	const dir = mkProject('pid-schema', { [Items + 'project-id.txt']: 'schema: 2\nproject_id: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\n' });
	check('project-id.txt の schema が 1 でなければエラー', errorWith(checkRun(dir), 'project-id'));
}
{
	const dir = mkProject('pid-nokey', { [Items + 'project-id.txt']: 'schema: 1\n' });
	check('project_id のキーが無ければエラー', errorWith(checkRun(dir), 'project-id'));
}

console.log('--- 置き場 (状態のフォルダ)');
{
	const dir = std('place-root', { [Items + 'i261103-01-直下.md']: issueText() });
	check('items/ 直下に課題があればエラー (place)', errorWith(checkRun(dir), 'place', 'i261103-01-直下.md'));
}
{
	const dir = std('place-other', { [Items + 'other/i261103-01-別.md']: issueText() });
	check('todo / doing / done / archived 以外のフォルダに課題があればエラー (place)', errorWith(checkRun(dir), 'place'));
}
{
	const dir = std('place-state-key', { [Name1]: issueText({ state: '未' }) });
	check('state キーが残っていればエラー (state-key。状態はフォルダで持つ)', errorWith(checkRun(dir), 'state-key'));
}

console.log('--- ファイル名');
{
	const dir = std('name-nonissue', { [Todo + 'memo.md']: '# メモ\n' });
	check('状態のフォルダの中に、i で始まらない .md があればエラー (name)', errorWith(checkRun(dir), 'name', 'memo.md'));
}
{
	const dir = std('name-space', { [Todo + 'i261103-01-a b.md']: issueText() });
	check('件名に空白があればエラー (name)', errorWith(checkRun(dir), 'name'));
}
{
	const dir = std('name-lowerl', { [Todo + 'i261103-0l-小文字のエル.md']: issueText({ id: 'i261103-0l' }) });
	check('連番に小文字の l を使えばエラー (L と書く決め)', errorWith(checkRun(dir), 'name'));
}
{
	const dir = std('name-noslug', { [Todo + 'i261103-01.md']: issueText() });
	check('件名の無いファイル名 (<id>.md) はエラー (name)', errorWith(checkRun(dir), 'name'));
}
{
	const dir = std('name-long', { [Todo + 'i261103-01-' + 'あ'.repeat(31) + '.md']: issueText() });
	check('件名が 30 文字を超えれば警告 (slug-long)。エラーではない', warnWith(checkRun(dir), 'slug-long'));
}
{
	const dir = std('name-id-mismatch', { [Todo + 'i261103-02-x.md']: issueText({ id: 'i261103-01' }) });
	check('id キーがファイル名の先頭と違えばエラー (value)', errorWith(checkRun(dir), 'value', 'i261103-02-x.md'));
}

console.log('--- メタ情報の形');
{
	const dir = std('meta-nofence', { [Name1]: 'id: i261103-01\n\n本文\n' });
	check('先頭が --- でなければエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('meta-unclosed', { [Name1]: '---\nschema: 1\nid: i261103-01\n' });
	check('閉じの --- が無ければエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('meta-empty-value', { [Name1]: issueText({ group: '' }) });
	check('値が空のキーはエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('meta-dup', { [Name1]: issueText().replace('group: html2md\n', 'group: html2md\ngroup: less\n') });
	check('キーが重複すればエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('meta-badline', { [Name1]: issueText().replace('group: html2md\n', 'group: html2md\nこれはキーではない\n') });
	check('キー: 値の形でない行があればエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('meta-blankline', { [Name1]: issueText().replace('group: html2md\n', 'group: html2md\n\n') });
	check('メタ情報の中の空行はエラー (meta)', errorWith(checkRun(dir), 'meta'));
}
{
	const dir = std('enc-bom', { [Name1]: '\uFEFF' + issueText() });
	check('BOM があればエラー (encoding)', errorWith(checkRun(dir), 'encoding'));
}
{
	const dir = std('enc-crlf', { [Name1]: issueText().split('\n').join('\r\n') });
	check('CRLF があればエラー (encoding)', errorWith(checkRun(dir), 'encoding'));
}

console.log('--- 必須キーと値');
for (const key of ['schema', 'id', 'title', 'group', 'created']) {
	const dir = std('key-' + key, { [Name1]: issueText({ [key]: null }) });
	check('必須の ' + key + ' が無ければエラー (key)', errorWith(checkRun(dir), 'key'));
}
{
	const dir = std('value-schema', { [Name1]: issueText({ schema: '2' }) });
	check('schema が 1 以外ならエラー (value)', errorWith(checkRun(dir), 'value'));
}
{
	const dir = std('value-created-format', { [Name1]: issueText({ created: '2026/11/03' }) });
	check('created が yyyy-mm-dd でなければエラー (value)', errorWith(checkRun(dir), 'value'));
}
{
	const dir = std('value-created-real', { [Name1]: issueText({ created: '2026-02-30' }) });
	check('created が実在しない日付ならエラー (value)', errorWith(checkRun(dir), 'value'));
}
{
	const dir = std('value-confirmed', { [Name1]: issueText({ from: 'project-a #1', confirmed: 'yes' }) });
	check('confirmed が true / false 以外ならエラー (value)', errorWith(checkRun(dir), 'value'));
}
{
	const dir = std('value-refs', { [Name1]: issueText({ refs: '123, ' }) });
	check('refs の形が違えばエラー (value)', errorWith(checkRun(dir), 'value'));
}
{
	const dir = std('value-refs-chat-bad', { [Name1]: issueText({ refs: 'i261103-02, #abc' }) });
	check('refs の chat の発言の番号が #数字 でなければエラー (value)', errorWith(checkRun(dir), 'value'));
}

console.log('--- version ・ released ・ kind ・ note (課題 i261117-03。決定 269-A 〜 272-B)');
{
	const dir = std('keys-ok', { [Name1]: issueText({ version: '0.0.1347', released: '2026-11-17 11:30', kind: 'fix', note: '|\n  1 行目\n  2 行目: コロン "引用符"' }) });
	const r = checkRun(dir);
	check('4 つの鍵 (note は | の塊) があっても、問題なし。警告 (unknown-key ・ key-order) も出ない', r.code === 0 && r.out.includes('問題なし') && !r.out.includes('[警告]'), r.out);
}
{
	const dir = std('keys-order', { [Name1]: issueText().replace(/\n---\n/,'\nnote: あ\nversion: 1\n---\n') });
	check('note が version より前なら警告 (key-order)', warnWith(checkRun(dir), 'key-order'), checkRun(dir).out);
}
{
	const dir = std('keys-released-slash', { [Name1]: issueText({ released: '2026/11/17 11:30' }) });
	check('released がスラッシュ区切りならエラー (value)', errorWith(checkRun(dir), 'value'), checkRun(dir).out);
}
{
	const dir = std('keys-released-real', { [Name1]: issueText({ released: '2026-02-30 11:30' }) });
	check('released が実在しない日時ならエラー (value)', errorWith(checkRun(dir), 'value'), checkRun(dir).out);
}
{
	const dir = std('keys-released-time', { [Name1]: issueText({ released: '2026-11-17 24:00' }) });
	check('released の時刻が 24:00 ならエラー (value)', errorWith(checkRun(dir), 'value'), checkRun(dir).out);
}
{
	const dir = std('keys-block-empty', { [Name1]: issueText({ note: '|' }) });
	check('note: | のあとに行が無ければエラー (meta。値が空)', errorWith(checkRun(dir), 'meta'), checkRun(dir).out);
}
{
	const dir = std('keys-block-dup', { [Name1]: issueText({ note: '|\n  あ' }).replace(/\n---\n/, '\nnote: い\n---\n') });
	check('note が重複すればエラー (meta)', errorWith(checkRun(dir), 'meta'), checkRun(dir).out);
}
{
	const dir = std('keys-indent-without-block', { [Name1]: issueText({ kind: 'fix' }).replace('kind: fix', 'kind: fix\n  字下げだけの行') });
	check('塊でない鍵のあとの字下げの行は、今までどおりエラー (meta)', errorWith(checkRun(dir), 'meta'), checkRun(dir).out);
}

console.log('--- version ・ kind の形 (課題 i261118-02。決定 275-A: 警告だけ)');
for (const [name, over, expectWarn] of [
	['version が数字とドット', { version: '0.0.1347' }, false],
	['version に v が付く', { version: 'v0.0.1347' }, true],
	['version に空白が入る', { version: '0.0 1' }, true],
	['kind が小文字の英数字', { kind: 'fix' }, false],
	['kind に ハイフンと下線', { kind: 'new-feature_2' }, false],
	['kind に大文字', { kind: 'Fix' }, true],
	['kind に日本語', { kind: '直し' }, true],
] as [string, Record<string, string>, boolean][]) {
	const dir = std('form-' + name, { [Name1]: issueText(over) });
	const r = checkRun(dir);
	if (expectWarn) check(`${name} なら警告 (value)。エラーではない`, warnWith(r, 'value'), r.out);
	else check(`${name} は、警告もエラーも出ない`, r.code === 0 && !r.out.includes('[警告]'), r.out);
}

console.log('--- 警告で済むもの');
{
	const text = issueText().replace('title: li の中の表を、表のまま出す\ngroup: html2md\n', 'group: html2md\ntitle: li の中の表を、表のまま出す\n');
	const dir = std('warn-order', { [Name1]: text });
	check('キーの順が仕様と違えば警告 (key-order)。エラーではない', warnWith(checkRun(dir), 'key-order'));
}
{
	const dir = std('warn-unknown', { [Name1]: issueText({ priority: 'high' }) });
	check('知らないキーは警告 (unknown-key)。エラーではない', warnWith(checkRun(dir), 'unknown-key'));
}
{
	const dir = std('warn-confirmed', { [Name1]: issueText({ confirmed: 'false' }) });
	check('from が無いのに confirmed があれば警告 (confirmed)', warnWith(checkRun(dir), 'confirmed'));
}
{
	const dir = std('warn-group', {
		[Items + 'groups.txt']: 'less\nhtml2md\n',
		[Name1]: issueText({ group: 'check-public' }),
	});
	check('groups.txt があり、課題の group が載っていなければ警告 (group)', warnWith(checkRun(dir), 'group'));
}
{
	const dir = std('ok-group', {
		[Items + 'groups.txt']: 'less\nhtml2md\n',
		[Name1]: issueText({ group: 'html2md' }),
	});
	check('groups.txt に載っている group は警告にならない', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[警告]'));
}
{
	const dir = std('err-group-dup', { [Items + 'groups.txt']: 'less\nless\n' });
	check('groups.txt に同じ名前が 2 度あればエラー (group)', errorWith(checkRun(dir), 'group', 'groups.txt'));
}

console.log('--- refs');
{
	const dir = std('refs-missing', { [Name1]: issueText({ refs: 'i261103-99' }) });
	check('refs の課題が見つからなければ警告 (refs)', warnWith(checkRun(dir), 'refs'));
}
{
	const dir = std('refs-issue', {
		[Name1]: issueText({ refs: 'i261103-02' }),
		[Done + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }),
	});
	check('refs の課題が、どの状態のフォルダにあっても警告にならない', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[refs]'), checkRun(dir).out);
}
{
	const dir = std('refs-plan', {
		[Name1]: issueText({ refs: 'p261103-01, r261025-01' }),
		'notes/10_plan/p261103-01-課題管理ツール.html': '<html></html>\n',
		'notes/01_research/r261025-01-失敗の振り返り.html': '<html></html>\n',
	});
	check('refs の計画 ・ 調査が notes/ にあれば警告にならない', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[refs]'), checkRun(dir).out);
}
{
	const dir = std('refs-other-project', { [Name1]: issueText({ refs: 'ai-chat-lite:i261101-04' }) });
	check('refs の プロジェクト名:番号 は、外を読まないので確かめない', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[refs]'), checkRun(dir).out);
}
{
	const dir = std('refs-chat', {
		[Name1]: issueText({ refs: 'i261103-02, #1923' }),
		[Done + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }),
	});
	check('refs の chat の発言の番号 (#1923) は、探す先が無いので、エラーにも警告にもならない', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[refs]'), checkRun(dir).out);
}
{
	const dir = std('refs-chat-m', {
		[Name1]: issueText({ refs: 'i261103-02, m261117-0c, m261117-z001' }),
		[Done + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }),
	});
	check('refs の新しい発言の番号 (m261117-0c ・ m261117-z001) は、探す先が無いので、エラーにも警告にもならない (m261203-03)', checkRun(dir).code === 0 && !checkRun(dir).out.includes('[refs]'), checkRun(dir).out);
}
{
	const dir = std('refs-chat-m-bad', { [Name1]: issueText({ refs: 'm261117-0c1' }) });
	check('refs の m261117-0c1 (連番が奇数桁) は、形が違うのでエラー', checkRun(dir).code !== 0 && checkRun(dir).out.includes('refs の形が違う'), checkRun(dir).out);
}

console.log('--- 重複');
{
	const dir = std('dup-same-folder', {
		[Todo + 'i261103-01-a.md']: issueText(),
		[Todo + 'i261103-01-b.md']: issueText(),
	});
	check('同じ id が 2 つのファイルにあればエラー (duplicate)。別の PC で件名違いに立った場合', errorWith(checkRun(dir), 'duplicate'));
}
{
	const dir = std('dup-folders', {
		[Todo + 'i261103-01-a.md']: issueText(),
		[Archived + 'i261103-01-b.md']: issueText(),
	});
	check('todo/ と archived/ のように、フォルダをまたいで同じ id があればエラー (duplicate)', errorWith(checkRun(dir), 'duplicate'));
}

console.log('--- やること ・ 報告元の確認 (済は done/ ・ archived/ に置く)');
{
	const dir = std('todo-open-done', { [Done + 'i261103-01-a.md']: issueText({}, '\n## やること\n- [済] a\n- [着手] b\n') });
	check('done/ にあるのに、着手のやることが残っていればエラー (todo)', errorWith(checkRun(dir), 'todo'));
}
{
	const dir = std('todo-open-archived', { [Archived + 'i261103-01-a.md']: issueText({}, '\n## やること\n- [未] a\n') });
	check('archived/ にあるのに、未のやることが残っていればエラー (todo)', errorWith(checkRun(dir), 'todo'));
}
{
	const dir = std('todo-badstate', { [Name1]: issueText({}, '\n## やること\n- [保留] a\n') });   // i261205-01: [ ] ・ [x] ・ [X] は md の形として数える (決定 298-1-A)。それ以外の語を誤りの見本にする
	check('やることの状態が 未 / 着手 / 済 (と md の形) 以外ならエラー (todo)', errorWith(checkRun(dir), 'todo'));
}
{
	// 旧 HTML から移した本文には、リンクの列挙 (- [文](先)) がある。やることの行と読み違えない
	const dir = std('todo-link', { [Name1]: issueText({}, '\n- [第1部 基礎編](docs/01.html)\n- [別の資料](../x.md#a)\n') });
	const r = checkRun(dir);
	check('- [文](先) はリンクの列挙で、やることの行として検査しない', r.code === 0 && !r.out.includes('[todo]'), JSON.stringify(r));
}
{
	const dir = std('todo-fine', { [Name1]: issueText({}, '\n## やること\n- [未] a\n- [着手] b\n- [済] c\n') });
	check('todo/ の課題に、未・着手・済のやることが混ざっていてもよい', checkRun(dir).code === 0);
}
{
	const dir = std('confirmed-missing', { [Name1]: issueText({ from: 'project-a #1' }) });
	check('from があるのに confirmed が無ければエラー (confirmed)', errorWith(checkRun(dir), 'confirmed'));
}
{
	const dir = std('confirmed-false-done', { [Done + 'i261103-01-a.md']: issueText({ from: 'project-a #1', confirmed: 'false' }) });
	check('報告元の確認が false でも、done/ にあってよい (確認が未のまま済にした印。i261203-03)', !errorWith(checkRun(dir), 'confirmed') && checkRun(dir).code === 0, checkRun(dir).out);
}
{
	const dir = std('confirmed-false-archived', { [Archived + 'i261103-01-a.md']: issueText({ from: 'project-a #1', confirmed: 'false' }) });
	check('報告元の確認が false でも、archived/ にあってよい', !errorWith(checkRun(dir), 'confirmed') && checkRun(dir).code === 0, checkRun(dir).out);
}
{
	const dir = std('confirmed-false-todo', { [Name1]: issueText({ from: 'project-a #1', confirmed: 'false' }) });
	check('報告元の確認が false でも、todo/ ・ doing/ にあれば問題ない (済にしなければよい)', checkRun(dir).code === 0, checkRun(dir).out);
}

console.log('--- 課題の書き方の検査 (i261212-01。決定 d1〜d7。警告のみ)');
{
	const TodoHead = '\n## やること\n';
	/** 警告 (code ごと) の行。1 ファイル 1 件 (d7) */
	const lines = (r: Result, code: string): string[] => r.out.split('\n').filter((l) => l.startsWith('[警告] ') && l.includes('[' + code + ']'));
	const longText = (n: number): string => 'あ'.repeat(n);
	// form-todo-missing: ## やること が無い (todo/ ・ doing/ だけ。d5)
	{
		const dir = std('form-missing', {
			[Name1]: issueText({}, '\n場所: x\n影響: y\n'),
			[Doing + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }, '\n本文だけ\n'),
			[Done + 'i261103-03-c.md']: issueText({ id: 'i261103-03' }, '\n本文だけ\n'),
			[Archived + 'i261103-04-d.md']: issueText({ id: 'i261103-04' }, '\n本文だけ\n'),
			[Todo + 'i261103-05-e.md']: issueText({ id: 'i261103-05' }, TodoHead + '- [未] a\n'),
		});
		const r = checkRun(dir);
		const w = lines(r, 'form-todo-missing');
		check('form-todo-missing: ## やること が無い todo/ ・ doing/ の課題に警告 (終了コード 0)', r.code === 0 && w.length === 2 && w.some((l) => l.includes('i261103-01')) && w.some((l) => l.includes('i261103-02')), r.out);
		check('form-todo-missing: done/ ・ archived/ と、見出しがある課題には出さない (d5)', !w.some((l) => l.includes('i261103-03') || l.includes('i261103-04') || l.includes('i261103-05')), r.out);
	}
	{
		const dir = std('form-missing-variants', {
			[Todo + 'i261103-01-a.md']: issueText({}, '\n## やること (調査)\n- [未] a\n'),
			[Todo + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }, '\n## やることの整理\n- [未] a\n'),
			[Todo + 'i261103-03-c.md']: issueText({ id: 'i261103-03' }, '\n```\n## やること\n```\n- [未] a\n'),
			[Todo + 'i261103-04-d.md']: issueText({ id: 'i261103-04' }, '\n### やること\n- [未] a\n'),
		});
		const w = lines(checkRun(dir), 'form-todo-missing');
		check('form-todo-missing: 見出しは「## やること」のあとが行末 ・ 空白 ・ ( のものだけ。後ろに字が続く (やることの整理) ・ フェンスの中 ・ ### は見出しと数えず警告', w.length === 3 && !w.some((l) => l.includes('i261103-01')) && ['i261103-02', 'i261103-03', 'i261103-04'].every((id) => w.some((l) => l.includes(id))), w.join('\n'));
	}
	// todo-long: コードポイントで数える。199 ・ 200 ・ 201 (境界)
	{
		const dir = std('todo-long', {
			[Name1]: issueText({}, TodoHead + `- [未] ${longText(199)}\n- [未] ${longText(200)}\n- [未] ${longText(201)}\n- [済] ${longText(250)}\n`),
		});
		const r = checkRun(dir);
		const w = lines(r, 'todo-long');
		check('todo-long: 既定 200 字。201 字以上の行だけ警告し、199 ・ 200 字は出さない (終了コード 0)', r.code === 0 && w.length === 1, r.out);
		check('todo-long: 1 ファイル 1 件で、超えた行の行番号を全部並べる', w.length === 1 && w[0].includes('(12, 13 行目)'), w.join('\n'));   // 本文は 8 行目から。## やること = 9 ・ 199 字 = 10 ・ 200 字 = 11 ・ 201 字 = 12 ・ 済の 250 字 = 13
	}
	{
		const emoji = '😀'.repeat(200);   // UTF-16 では 400 だが、コードポイントでは 200
		const dir = std('todo-long-cp', { [Name1]: issueText({}, TodoHead + `- [未] ${emoji}\n`) });
		check('todo-long: 字数はコードポイントで数える (サロゲートペア 200 字は超えない)', lines(checkRun(dir), 'todo-long').length === 0);
	}
	{
		const dir = std('todo-long-fence', { [Name1]: issueText({}, TodoHead + '- [未] a\n\n```\n- [未] ' + longText(300) + '\n```\n') });
		check('todo-long: コードフェンスの中の行は数えない', lines(checkRun(dir), 'todo-long').length === 0);
	}
	{
		const dir = std('todo-max', { [Name1]: issueText({}, TodoHead + `- [未] ${longText(50)}\n- [未] ${longText(10)}\n`) });
		check('--todo-max 40 で、50 字の行が警告になる', lines(checkRun(dir, ['--todo-max', '40']), 'todo-long').length === 1);
		check('--todo-max 50 なら、50 字の行は警告にならない', lines(checkRun(dir, ['--todo-max', '50']), 'todo-long').length === 0);
		for (const bad of ['0', '-1', '2.5', 'abc', '']) {
			const r = checkRun(dir, ['--todo-max', bad]);
			check(`--todo-max ${JSON.stringify(bad)} は使い方の誤り (終了コード 5)`, r.code === 5 && r.err.includes('--todo-max'), `code=${r.code} err=${r.err}`);
		}
		check('--todo-max に値が無ければ終了コード 5', run(['check', '--root', dir, '--todo-max'], dir).code === 5);
	}
	// todo-double: 状態の語の二重書き
	{
		const dir = std('todo-double', {
			[Name1]: issueText({}, TodoHead + '- [未] [未] a\n- [着手] [済] b\n- [済] [未] c\n- [未] 普通\n'),
			[Done + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }, TodoHead + '- [済] [済] x\n'),
		});
		const r = checkRun(dir);
		const w = lines(r, 'todo-double');
		check('todo-double: 行頭の語のあとに、さらに [未] [着手] [済] が続く行を警告 (1 ファイル 1 件で行番号を並べる。10 ・ 11 ・ 12 行目。13 行目の普通の行は入れない)', w.some((l) => l.includes('i261103-01') && l.includes('10, 11, 12') && !l.includes('13')), r.out);
		check('todo-double: done/ の課題にも出す (d3。全件が対象)', w.some((l) => l.includes('i261103-02')), r.out);
	}
	{
		const dir = std('todo-double-fine', { [Name1]: issueText({}, TodoHead + '- [未] 文の中の [未] という語\n- [済] ok\n') });
		check('todo-double: 文の途中に語があるだけなら出さない (文の先頭だけ見る)', lines(checkRun(dir), 'todo-double').length === 0);
	}
	// form-order: やること が事後レビューより後ろ (d4=B ・ d6=A)
	{
		const dir = std('form-order', {
			[Todo + 'i261103-01-a.md']: issueText({}, '\n## コードレビュー (2026-12-12 10:00)\n- 指摘\n\n## やること\n- [未] a\n'),
			[Todo + 'i261103-02-b.md']: issueText({ id: 'i261103-02' }, '\n## やること\n- [未] a\n\n## 事前レビュー (2026-12-12 10:00)\n- 指摘\n\n## コードレビュー\n- 指摘\n'),
			[Todo + 'i261103-03-c.md']: issueText({ id: 'i261103-03' }, '\n## 事前レビュー\n- 指摘\n\n## やること\n- [未] a\n'),
			[Todo + 'i261103-04-d.md']: issueText({ id: 'i261103-04' }, '\n## 事後レビュー\n- x\n\n## やること\n- [未] a\n'),
			[Todo + 'i261103-05-e.md']: issueText({ id: 'i261103-05' }, '\n## 再現手順\n- x\n\n## やること\n- [未] a\n'),
			[Todo + 'i261103-06-f.md']: issueText({ id: 'i261103-06' }, '\n```\n## 事後レビュー\n```\n## やること\n- [未] a\n'),
			[Todo + 'i261103-07-g.md']: issueText({ id: 'i261103-07' }, '\n## 実装後のレビュー\n- x\n\n## やること\n- [未] a\n'),
			[Todo + 'i261103-08-h.md']: issueText({ id: 'i261103-08' }, '\n## ソースレビュー\n- x\n\n## 事前レビューの再評価\n- y\n\n## やること\n- [未] a\n'),
		});
		const r = checkRun(dir);
		const w = lines(r, 'form-order');
		const hit = (id: string): boolean => w.some((l) => l.includes(id));
		check('form-order: ## やること が コード・事後・再・ソース・実装後 のレビュー見出しより後ろなら警告 (1 ・ 4 ・ 7 ・ 8。終了コード 0)', r.code === 0 && [1, 4, 7, 8].every((n) => hit('i261103-0' + n)), r.out);
		check('form-order: やること が先 ・ 事前レビューが後 ・ レビュー見出しが無い ・ 再現手順 (レビューでない) ・ フェンスの中の見出しは出さない (2 ・ 3 ・ 5 ・ 6)。事前レビューの前でも出さない (d4=B)', [2, 3, 5, 6].every((n) => !hit('i261103-0' + n)), r.out);
		check('form-order: 事前の語を含む見出し (事前レビューの再評価) は事後と数えない', w.filter((l) => l.includes('i261103-08')).length === 1 && w.every((l) => l.includes('行目')), r.out);
	}
	{
		const dir = std('form-order-missing', { [Name1]: issueText({}, '\n## コードレビュー\n- x\n') });
		check('form-order: ## やること が無い課題には出さない (form-todo-missing だけ)', lines(checkRun(dir), 'form-order').length === 0 && lines(checkRun(dir), 'form-todo-missing').length === 1);
	}
	// --since
	{
		const dir = std('since', {
			[Todo + 'i261201-01-a.md']: issueText({ id: 'i261201-01' }, '\n本文\n'),
			[Todo + 'i261208-01-b.md']: issueText({ id: 'i261208-01' }, '\n本文\n'),
			[Todo + 'i261210-0L-c.md']: issueText({ id: 'i261210-0L' }, '\n本文\n'),
			[Todo + 'i261210-0m-d.md']: issueText({ id: 'i261210-0m' }, '\n本文\n'),
		});
		const all = lines(checkRun(dir), 'form-todo-missing');
		check('--since が無ければ、全件が対象 (d5=B。既定の --since は無い)', all.length === 4, all.join('\n'));
		const w = lines(checkRun(dir, ['--since', 'i261208']), 'form-todo-missing');
		check('--since i261208 は、日付の部分が i261208 以上の課題だけを検査する (i261201 は対象外)', w.length === 3 && !w.some((l) => l.includes('i261201-01')), w.join('\n'));
		const w2 = lines(checkRun(dir, ['--since', 'i261210-0m']), 'form-todo-missing');
		check('--since i261210-0m は、連番まで見る。36 進数の順 (0L < 0m) で、0L は対象外', w2.length === 1 && w2[0].includes('i261210-0m'), w2.join('\n'));
		for (const bad of ['261208', 'i26120', 'i261208-0', 'I261208', 'i261208-0l', 'x']) {
			const r = checkRun(dir, ['--since', bad]);
			check(`--since ${bad} は使い方の誤り (終了コード 5)`, r.code === 5 && r.err.includes('--since'), `code=${r.code} err=${r.err}`);
		}
	}
	{
		const dir = std('since-old-checks', { [Todo + 'i261201-01-a.md']: issueText({ id: 'i261201-01', kind: '不具合' }, '\n本文\n') });
		check('--since は新しい 4 種だけを絞り、前からの検査 (kind の形) は全件に出す', warnWith(checkRun(dir, ['--since', 'i261210']), 'value') && lines(checkRun(dir, ['--since', 'i261210']), 'form-todo-missing').length === 0);
	}
	{
		const dir = std('json-new-codes', { [Name1]: issueText({}, '\n本文\n') });
		const r = checkRun(dir, ['--json']);
		let parsed: { warnings?: number; findings?: { level: string; code: string }[] } = {};
		try { parsed = JSON.parse(r.out); } catch { /* 下で失敗にする */ }
		check('--json の findings に、新しい code (form-todo-missing) が warning で出る', (parsed.findings ?? []).some((f) => f.code === 'form-todo-missing' && f.level === 'warning') && parsed.warnings === 1, r.out);
	}
}

// i270103-01 (決定 401-A): 宣言した番号で課題を立てる
console.log('--- new --id');
{
	const dir = std('new-id', {});
	const newId = (id: string, title = 't') => run(['new', '--title', title, '--group', 'g', '--id', id, '--root', dir], work);
	const todoNames = (): string[] => { try { return fs.readdirSync(path.join(dir, ...Todo.split('/'))).sort(); } catch { return []; } };
	const r = newId('i300101-04');
	check('--id で指定した番号の課題を作る (ファイル名と id の行)', r.code === 0 && todoNames().length === 1 && todoNames()[0].startsWith('i300101-04-') && fs.readFileSync(path.join(dir, ...Todo.split('/'), todoNames()[0]), 'utf8').includes('\nid: i300101-04\n'), r.out + r.err);
	const same = newId('i300101-04', 'u');
	check('手元に既にある番号は、何も作らずに断る', same.code !== 0 && same.err.includes('i300101-04') && todoNames().length === 1, same.out + same.err);
	// 形が違う番号は断る (欠番の l、00、桁、日付に無い日)
	for (const bad of ['i300101-00', 'i300101-l1', 'i300101-L1', 'i300101-4', 'i301301-01', 'i300230-01', '300101-05', 'i300101-05-x', '']) {
		const b = newId(bad);
		check(`--id ${JSON.stringify(bad)} は終了コード 5 で形の違いを言い、何も作らない`, b.code === 5 && b.err.includes('--id') && b.err.includes('形が違う') && todoNames().length === 1, `code=${b.code} ${b.out}${b.err}`);
	}
	// 予約だけが残っている番号 (別の worktree が取った等) も断る
	const gone = newId('i300101-06');
	for (const n of todoNames().filter((x) => x.startsWith('i300101-06-'))) fs.rmSync(path.join(dir, ...Todo.split('/'), n));
	const reused = newId('i300101-06');
	check('予約済みの番号は、ファイルが無くても断る', gone.code === 0 && reused.code !== 0 && reused.err.includes('予約') && todoNames().length === 1, reused.out + reused.err);
	const h = runChild(['--help'], work);
	check('--help の issue new に --id を載せる', h.out.split('\n').some((l) => l.includes('issue new --title') && l.includes('[--id <番号>]')), h.out.slice(0, 600));
}

console.log('--- 呼び方 ・ 出力');
{
	const dir = std('find-up', {[Name1]: issueText() });
	const r = run(['check'], path.join(dir, 'notes', '40_issues'));
	check('--root が無ければ、作業フォルダから親をたどってプロジェクトを見つける', r.code === 0 && r.out.includes('課題 1 件'), r.out);
}
{
	const lonely = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-tests-'));
	try {
		const r = runChild(['check'], lonely);
		check('プロジェクトが見つからなければ終了コード 5', r.code === 5, 'code=' + r.code);
	} finally {
		fs.rmSync(lonely, { recursive: true, force: true });
	}
}
{
	const dir = mkProject('no-items', { 'README.md': '# x\n' });
	check('items/ が無いプロジェクトを --root で指せば、終了コード 5', checkRun(dir).code === 5);
}
{
	// i261204-01: 存在しないフォルダを --root に渡したとき、何も作らず失敗にする
	for (const sub of [['new', '--title', 'x', '--group', 'g'], ['init']]) {
		const ghost = path.join(work, 'ghost-' + sub[0]);
		fs.rmSync(ghost, { recursive: true, force: true });
		const r = run([...sub, '--root', ghost], work);
		check(`存在しないフォルダを --root に渡した issue ${sub[0]} は、終了コード 5 で、理由を出す`, r.code === 5 && r.err.includes('--root'), `code=${r.code} err=${r.err}`);
		check(`存在しないフォルダを --root に渡した issue ${sub[0]} は、そのフォルダを作らない`, !fs.existsSync(ghost));
		const asFile = path.join(work, 'ghost-file-' + sub[0]);
		fs.writeFileSync(asFile, 'keep');
		const rf = run([...sub, '--root', asFile], work);
		check(`ファイルを --root に渡した issue ${sub[0]} は、終了コード 5 で、ファイルを変えない`, rf.code === 5 && rf.err.includes('フォルダではない') && fs.readFileSync(asFile, 'utf8') === 'keep', `code=${rf.code} err=${rf.err}`);
	}
	const emptyNew = mkProject('empty-root-new', {});
	// i261227-01: 番号の予約が、ユーザの本物の置き場 (~/.ai-agent-tools/numbers) に書かれていた。名前だけを前後で比べる (ほかの道具が増やした分は数えない)
	const homeReserved = (): string => {
		try { return fs.readdirSync(path.join(os.homedir(), '.ai-agent-tools', 'numbers')).filter((n) => n.endsWith('_empty-root-new')).sort().join(','); } catch { return ''; }
	};
	const homeBefore = homeReserved();
	check('存在する空のフォルダを --root に渡した issue new は、置き場と課題を作る (今ある動き)', run(['new', '--title', 'x', '--group', 'g', '--root', emptyNew], work).code === 0 && fs.existsSync(path.join(emptyNew, 'notes', '40_issues', 'items', 'project-uuid.txt')));
	check('issue new の番号の予約は、試験用の置き場に入る', fs.existsSync(numbers) && fs.readdirSync(numbers).some((n) => n.endsWith('_empty-root-new')));
	check('issue new の番号の予約を、ユーザの本物の置き場に書かない', homeReserved() === homeBefore);
	const empty = mkProject('empty-root', {});
	check('存在する空のフォルダを --root に渡した issue init は、置き場を作る (今ある動き)', run(['init', '--root', empty], work).code === 0 && fs.existsSync(path.join(empty, 'notes', '40_issues', 'items', 'project-uuid.txt')));
}
{
	// 課題ファイルの形を、help が教える (使い始めるときに読むため)
	const h = runChild(['--help'], work);
	// 語を全文から探すと、ほかの段落の同じ語に当たる (i261231-01)。「課題ファイルの形」の段落に絞り、1 行で言うものは 1 行の中で見る
	const formAt = h.out.indexOf('課題ファイルの形 (');
	const formText = formAt >= 0 ? h.out.slice(formAt) : '';
	const formLine = (...words: string[]): boolean => formText.split('\n').some((l) => words.every((w) => l.includes(w)));
	check('--help が、課題ファイルの形 (frontmatter の鍵 ・ ## やること ・ - [未] ・ フォルダが状態) を教える', h.code === 0 && ['schema: 1', 'group:', 'confirmed: false', 'closed:', '## やること', '- [未]', '[着手]', 'doing|', '鍵の順は', 'issue todo --done', '字下げした'].every((s) => formText.includes(s)), formText.slice(0, 600));
	// i261205-01 (決定 298-1-A ・ 298-2-A ・ 299-1-B): 読む側の 5 形と、書き換えるたびに全行を語の形に直すこと
	check('--help が、やることの読む側の 5 形 (- [未] ・ - [着手] ・ - [済] ・ - [ ] ・ - [x] ・ - [X]) を教える', h.code === 0 && formLine('- [未]', '- [着手]', '- [済]', '- [ ]', '- [x]', '- [X]','空白は 1 つだけ'), formText.slice(-900));
	check('--help が、書き換えるたびにそのファイルのやることの全行を語の形に直す (差分が出る ・ issue set 等は直さない) ことを教える', h.code === 0 && formLine('全行を語の形', '差分が出る', 'issue set'), formText.slice(-900));
	check('--help が、数えない行 (* [ ] ・ コードフェンス ・ リンクの形) と、md の形以外 (- [] ・ - [~]) は issue check のエラーであることを教える', h.code === 0 && formLine('* [ ]', 'コードフェンス', 'リンクの形', '- [~]', 'issue check がエラー', '~~~', '閉じないフェンス', 'frontmatter', '[[ノート名]]', '- [ ](url)'), formText.slice(-900));
	check('--help に、古い「3 つだけ」の記述が残っていない', h.code === 0 && !h.out.includes('3 つだけ'), h.out.slice(-900));
	// 使う流れの要約が、副コマンドの一覧 (使い方:) の前に出る (i261205-02)
	const flowAt = h.out.indexOf('使う流れ');
	const usageAt = h.out.indexOf('使い方:');
	const flowText = flowAt >= 0 && usageAt > flowAt ? h.out.slice(flowAt, usageAt) : '';
	const flowCmds = ['issue init', 'issue new', 'issue todo <id> --add', 'issue list', 'issue show', 'issue view', 'issue set <id> --state 着手', 'issue todo <id> --done', 'issue set <id> --state 済', 'issue confirm', 'issue archive'];
	const flowPos = flowCmds.map((s) => flowText.indexOf(s));
	check('--help の先頭 (使い方: の前) に、使う流れ (init → new → todo --add → 見る → 着手 → --done → 済 → confirm → archive) の要約がこの順で出る', flowText !== '' && flowPos.every((p, i) => p >= 0 && (i === 0 || p > flowPos[i - 1])), `flowAt=${flowAt} usageAt=${usageAt} pos=${flowPos.join(',')}`);
	check('--help の使う流れが、済にできない条件 (やることが残る) と、confirmed が false でも済にできることを教える (決定 322-B)', flowText.includes('やることが残っていると、済にできない') && flowText.includes('confirmed が false のままでも済にできる'),flowText.slice(-300));
	check('--help の使う流れが、やってはいけない書き方 (短い 1 行 ・ 語の二重書き ・ kind の形 ・ ## やること ・ 鍵の順 ・ 題の頭の「不具合:」) を教える', ['やってはいけない', '短い 1 行', '[未] [未]', 'kind', '小文字の英数字', '## やること', '鍵の順', '不具合:'].every((s) => flowText.includes(s)), flowText.slice(-400));
	// 検査があるものだけに「警告」、無いものは「検査なし。目安」と書く (レビュー ⚠️1)。流れの補足 (レビュー 3 ・ 4 ・ 5 ・ 6)
	check('--help の「やってはいけない書き方」は、「issue check が指摘する」と言い切らず、検査があるもの (警告) と無いもの (検査なし ・ 目安) を分ける', !flowText.includes('issue check が指摘する') && flowText.includes('issue check が警告') && flowText.includes('検査なし') && flowText.includes('目安'), flowText.slice(-700));
	check('--help の使う流れが、archive の条件 (確認待ちが無い)・confirm を打つ引き金 (報告元が確かめて) ・ init の commit を教え、「済にする前に確認が要る」とは言わない', ['確認待ち', '報告元が確かめて', 'commit'].every((s) => flowText.includes(s)) && !flowText.includes('済にする前に確認が要る'), flowText.slice(0, 900));
	// 再レビュー: 二重書きの印を、検査なし (二重書きそのもの) と済の判定で止まる、に分ける。[済] [未] は止まらない。7 の行は括弧の補足を次の行へ
	// i261212-01: 二重書き ・ 長い行 ・ ## やること は検査ができた。印は「issue check が警告 <code>」にする
	check('--help の「状態の語の二重」は、印を「issue check が警告 todo-double。済の判定でも止まる」とし、- [済] [未] は済の判定では止まらないので警告で知らせることを教える', flowText.includes('issue check が警告 todo-double。済の判定でも止まる') && flowText.includes('- [済] [未]') && flowText.includes('済として数え止まらない') && !flowText.includes('二重書きの検査なし'), flowText.slice(-900));
	check('--help の「やってはいけない書き方」が、長い行 (todo-long。--todo-max) ・ ## やること (form-todo-missing ・ form-order。--since) の検査も教える', ['todo-long', '--todo-max', 'form-todo-missing', 'form-order', '--since'].every((s) => flowText.includes(s)) && h.out.includes('issue check [--root <dir>] [--json] [--todo-max <字数>] [--since <課題番号の頭>]'), flowText.slice(-900));
	check('--help の confirm の行 (8) は長くせず、括弧の補足を次の行 (2 段目と同じ字下げ) に置く', flowText.includes('issue confirm <id>') && flowText.split('\n').filter((l) => l.includes('issue confirm <id>')).every((l) => l.length <= 90 && !l.includes('報告元が確かめて')) && flowText.includes('\n                          (報告元が確かめて OK と返したら'), flowText.split('\n').filter((l) => l.includes('issue confirm <id>')).join(' | ').slice(0, 300));
	const bad = runChild(['frobnicate'], work);
	check('誤りの出力には、使う流れも出さず、issue --help を案内する (理由が流れないように)', bad.code === 5 && !bad.err.includes('使う流れ') && !bad.err.includes('## やること') && bad.err.includes('issue --help'), bad.err.slice(-300));
}
{
	const dir = std('args', {});
	check('知らないサブコマンドは終了コード 5', run(['frobnicate'], dir).code === 5);
	check('引数が無ければ終了コード 5 (使い方を出す)', run([], dir).code === 5);
	check('知らないオプションは終了コード 5', run(['check', '--bogus'], dir).code === 5);
	check('終了コードに 2 を使わない (Stop フックが 2 を「続ける」と読むため)', ![run(['frobnicate'], dir).code, run([], dir).code, run(['check', '--bogus'], dir).code].includes(2));
}
{
	const dir = std('json', {
		[Name1]: issueText({ state: '未' }),
		[Doing + 'i261103-02-b.md']: issueText({ id: 'i261103-02', priority: 'x' }),
		[Done + 'i261103-03-c.md']: issueText({ id: 'i261103-03' }),
	});
	const r = checkRun(dir, ['--json']);
	let parsed: { ok?: boolean; errors?: number; warnings?: number; issues?: number; todo?: number; doing?: number; done?: number; archived?: number; findings?: { level: string; code: string; file: string; message: string }[] } = {};
	try { parsed = JSON.parse(r.out); } catch { /* 下で失敗にする */ }
	check('--json は 1 つの JSON を出す (ok ・ errors ・ warnings ・ issues ・ todo ・ doing ・ done ・ archived ・ findings)',
		parsed.ok === false && parsed.errors === 1 && parsed.warnings === 1 && parsed.issues === 3 && parsed.todo === 1 && parsed.doing === 1 && parsed.done === 1 && parsed.archived === 0 && Array.isArray(parsed.findings), r.out);
	check('--json でも、エラーがあれば終了コード 1', r.code === 1);
	check('--json の findings に、重さ ・ 種別 ・ ファイル ・ 文を持つ', (parsed.findings ?? []).every((f) => f.level && f.code && f.file && f.message), r.out);
}
{
	const dir = std('readonly', { [Name1]: issueText({ state: '未' }) });
	const before = fs.readFileSync(path.join(dir, Name1), 'utf8');
	checkRun(dir);
	check('検査は何も書き換えない', fs.readFileSync(path.join(dir, Name1), 'utf8') === before);
}

console.log('');
console.log(`=== issue: ${pass} 件成功 ・ ${fail} 件失敗 ===`);
fs.rmSync(work, { recursive: true, force: true });
process.exit(fail === 0 ? 0 : 1);
