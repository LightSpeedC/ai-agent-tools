---
schema: 1
id: i261205-01
title: やること: markdown の - [ ] と - [x] を、- [未] と - [済] と同じに扱う
group: issue
created: 2026-12-05
started: 2026-12-05 10:54
---

利用者の提案 (12/5)。issue --help の形の説明を足したとき、- [ ] ・ - [x] が今は issue check でエラー (check.ts:343)、issue todo は無視する (ops.ts:315 の TodoItemLine) と分かった。一般の markdown の書き方でも動くようにする。決定 298-1-A ・ 298-2-A (12/5、利用者)。

決めたこと:
- 読む側 (issue check ・ issue todo の一覧と番号 ・ 済の判定) で、- [ ] を未、- [x] と - [X] を済として数える
- 書き換えるとき (--done ・ --doing ・ --undone) は、その行の書き方を保つ。- [ ] を済にすれば - [x]、- [x] を未にすれば - [ ]。着手は書き方が無いので、どちらの形からでも - [着手] になる。- [未] ・ - [済] の語の形の行は、語の形のまま
- 着手の別の書き方 (- [~] 等) は足さない
- 既存の課題 (notes/40_issues/) に - [ ] ・ - [x] は 0 件 (12/5 実測)。移行の影響は無い

今ある動き (守るもの):
- - [未] ・ - [着手] ・ - [済] の行は、今までどおり数え、書き換える
- 3 語と md の 3 形 (空白 ・ x ・ X) 以外 (- [保留] ・ - [~] 等) は、issue check がエラー
- 済 ・ archived に、未・着手のやること (- [ ] を含む) が残っていれば、issue check がエラー
- - [未](リンク) のような、リンクの形の行は、check は数えない。todo ・ set --state の済の判定は、今は数えている (食い違い。下の 1 で揃える)
- issue todo --add は、最後のやることの次に - [未] の形で足す

実装前のレビュー (tools-review、12/5。⚠️3 件・推測 6 件) の扱い。すべて推奨どおりに仮に決めた (利用者に聞かない):
- 1 (⚠️): やることを読む正規表現が 4 つ (check.ts TodoLine ・ ops.ts showIssue ・ TodoItemLine ・ markdown.ts TodoText) に割れている。読み方を 1 つの部品 (src/issue/todo.ts) に寄せ、4 か所から呼ぶ。揃えで動きが変わる点は意図して変える: todo ・ set --state の済の判定も、リンクの形 (- [x](url)) の行を数えなくなる (check と同じ)
- 2 (⚠️): show ・ todo の JSON の state は 未 / 着手 / 済 のまま (空白 ・ x ・ X は出さない)。元の書き方を出す鍵は足さない
- 3 (⚠️): render ・ view も md の形を知る (空白は未、x ・ X は済のバッジ)
- 4: 着手を経ると、元の書き方は残らない。- [ ] → --doing → - [着手] → --undone / --done は - [未] / - [済] (語の形)。着手に書き方を残す場所が無い (298-2-A)
- 5: - [X] の --done (済 → 済) は書き換えない。- [X] の --undone は - [ ]。- [ ] の --done は小文字の - [x]
- 6: - [] ・ - [  ] (空白 2) ・ - [ x] ・ - [<タブ>] は、md の形に数えず、今どおり check がエラー (md の形は、空白 1 つ ・ x ・ X だけ)
- 7: 箇条の記号は - だけ。* [ ] ・ + [ ] ・ 1. [ ] は数えない (help と TOOLS-USAGE に書く)
- 8: コードフェンス (```) の中の行は、どの経路でも数えない (部品で飛ばす)。例として書いた - [ ] が、黙って未に数えられて済の判定を止めないため。これも今より動きが変わる点 (今はフェンスの中も数える)
- 9: 試験で守る動き: リンクの形 ・ show/list/todo の JSON の state ・ render のバッジ ・ 着手を経た往復 ・ [X] の --done で変えない ・ [] 等がエラー ・ * [ ] を数えない ・ フェンスの中を数えない ・ check の「済に未が残る」が - [ ] でも出る。stats ・ migrate はやることを読まないので影響なし (レビューが確認)

決定 299-1-B (12/5、利用者。d3): 上の「決めたこと」の 2 つ目 (書き換えるときは行の書き方を保つ) と、レビュー対応の 4 ・ 5 は改める。書くのは常に語の形 (- [未] ・ - [着手] ・ - [済])。issue todo の書き換え (--add ・ --done ・ --doing ・ --undone) のたびに、そのファイルのやることの全行 (- [ ] ・ - [x] ・ - [X]) を語の形に直す。状態が変わらない操作 (- [X] の --done) でも直す。issue set 等、やることを書き換えない操作は直さない。差分が出ることは承知 (利用者「このツールの形式は [未] [済] が正式なので、ファイルを統一する」)。読む側 (md の 3 形を数える) と 298-2-A は変わらない。

実装の記録 (12/5): 試験を先に足し (tools/40_test/run-issue-todo-md-tests.ts。run-all-tests.ps1 に登録)、直す前の版で 30 件中 20 件が ❌Red になることを見てから、読み方を src/issue/todo.ts (scanTodos ・ withMark ・ toWordForm ・ stateOfMark) に寄せ、4 か所 (check.ts ・ ops.ts の showIssue と doneBlockers と todoItemsOf ・ markdown.ts の TodoText) から呼んだ (✅Green。新しい試験 29 件が bun ・ node、issue の試験 12 本が bun で全件成功、run-issue-tests は node でも成功)。run-issue-tests の古い期待 (- [x] を状態の誤りの見本にしていた) は、- [保留] に直した (決定 298-1-A による意図した変更)。
共有ツールの失敗 (12/5): 直している途中 (check.ts から TodoLine を消し、ops.ts の import を直す前の数秒) に、issue の全コマンドが「Export named 'TodoLine' not found」で落ちた (file-manager 側で issue stats が失敗)。bin/ の入口は作業ツリーの src/ を直接読むため。今後、実装は tools-w1 の worktree で行い、develop には試験が通ってから入れる (利用者の指示、12/5)。

## やること
- [済] 試験を先に足す (- [ ] ・ - [x] ・ - [X] を数える・番号が振られる・済の判定・--done で [x]・--undone で [ ]・--doing で [着手]・語の形は語のまま・[~] はエラー)。直す前の版で ❌Red を見る
- [済] check.ts ・ ops.ts の数え方と書き換えを直す
- [未] --help の形と TOOLS-USAGE の「3 つだけ」の記述を直す
- [未] 実装のあとのレビュー (tools-review)
