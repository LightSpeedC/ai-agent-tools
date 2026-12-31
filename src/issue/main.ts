/*
	issue: 課題管理ツール。計画は p261103-01、仕様は notes/50_spec/課題ファイルの形と検査.html。

		issue check [--root <dir>] [--json]                    課題ファイルと project-uuid.txt を検査する (読み取り専用)
		issue init [--root <dir>] [--new-id]                   project-uuid.txt を作る (あれば変えない。古い project-id.txt は移す。--new-id で振り直す)
		issue choice next [--no-range] [--root <dir>] [--json]   選択肢の通し番号を 1 つ予約して出す (計画 p261109-01)
		issue choice next --from <始まり> --count <個数> [--root <dir>] [--json]   番号の範囲をまとめて予約する (i261227-04)
	番号の予約は ~/.ai-agent-tools/numbers/<キー>/ に置き、worktree ・ 別の clone の間でも重ならない (計画 p261109-01)。
		issue new --title <題> --group <グループ> [--slug <件名>] [--from <報告元>] [--refs <番号,…>]
		          [--body <本文> | --body-file <ファイル>] [--state 未|保留] [--root <dir>] [--json]   todo/ (保留なら pending/) に課題を立てる
		issue show <id> [--root <dir>] [--json]                課題を 1 件読む
		issue list [--state 未,着手,保留,済,archived | --all] [--group <g>] [--unconfirmed] [--root <dir>] [--json]
		                                                       課題の一覧 (既定は未・着手)

	状態は、置いてあるフォルダ (todo / doing / pending / done / archived) で持つ。
	終了コード（2 は使わない。Stop フックが 2 を「続ける」と読むため）
		0 成功 (check は、エラーが無い。警告があってもよい)
		1 失敗 (check のエラー ・ 課題が見つからない ・ 重複 ・ 番号を使い切った)
		5 引数の誤り ・ プロジェクトが見つからない

	出力に絶対パスを出さない (ファイルはプロジェクトからの相対パス)。
	更新の操作 (new ・ set ・ todo ・ archive ・ unarchive) は、作業ツリーのファイルを変えるだけで、commit しない。
		issue set <id> --state 未|着手|保留|済 [--unconfirmed] [--root <dir>] [--json]   状態を変える (報告元の確認が未でも済にできる。--unconfirmed は付けなくても同じ) (隣のフォルダへ動かす。追跡中なら git mv)
		issue todo <id> [--add <文> | --done <n> | --doing <n> | --undone <n> | --skip <n> --by <誰> --reason <理由>] [--root <dir>] [--json]
		issue search <語> [--regex] [--state … | --all] [--group <g>] [--root <dir>] [--json]
		issue confirm <id> [--undo] [--root <dir>] [--json]         報告元の確認 (confirmed) を直す (その行だけ。フォルダは動かさない)
		issue archive --closed-before <yyyy-mm-dd> [--dry-run] [--root <dir>] [--json]
		issue archive <group|番号> ・ issue unarchive <group> [--root <dir>] [--json]
		issue regroup <旧> <新> [--dry-run] [--root <dir>] [--json]   グループ名を一括で付け替える
		issue render [<id>…] [--state … | --all] [--group <g>] [--out <ファイル>] [--standalone] [--root <dir>] [--json]
		                                                            HTML を作る (開かない。既定は _issues.html。渡す用は --standalone --out)
		issue view [--state … | --all] [--group <g>] [--root <dir>] [--json]
		                                                            _issues.html を作り直して、既定のアプリで開く (開けなければパスを出して終了コード 0)
	更新の操作 (new ・ set ・ todo ・ confirm ・ archive ・ unarchive) の最後に、_issues.html を作り直す (失敗しても警告だけ)。
		issue migrate [--dry-run | --apply] [--state-override <番号=状態,...>] [--root <dir>] [--json]
		                                                            旧 issues.html (と issues-archive.html) の課題を読み、移す計画を出す。いまは読み取りだけ
	いまはフェーズ 3b まで + migrate (check ・ init ・ new ・ show ・ list ・ search ・ set ・ todo ・ confirm ・ archive ・ unarchive ・ render ・ view ・ migrate)。
*/
import { runIssue } from './run.ts';

process.exit(runIssue(process.argv.slice(2)));
