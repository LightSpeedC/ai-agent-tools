---
schema: 1
id: i261205-02
title: issue の TOOLS-USAGE と --help を、使う流れ (課題を立てる → やることを足す → 見る → 済にする) の順に書き直す
group: issue
created: 2026-12-05
---

利用者の指摘 (12/5)。TOOLS-USAGE の issue の章は、置き場 → README → 1 件の形 → 主なコマンド (表) → 決定 → 移行、の順で、「何があるか」の説明になっている。課題を立てる ・ やることを足す ・ やることの状態を見る ・ やることが済んだとき ・ 課題が済んだとき、の流れ (ストーリー) が通しで書かれていない。issue --help にも、その要約が無い。

決めたこと (決定 300-1-A、12/5、利用者):
- TOOLS-USAGE の issue の章の頭 (置き場の前) に、使う流れの節を置く
- issue --help の先頭 (副コマンドの一覧の前) に、同じ流れの要約を置く

流れに書く場面 (案。コマンドと起きることは、実装で確かめて書く):
1. 使い始める (issue init)
2. 課題を立てる (issue new --title --group [--body] [--from] [--refs])
3. やることを足す (issue todo <id> --add。番号は字下げした行も含め上から通し。最後のやることの次に足す)
4. 今の状態を見る (issue list ・ issue todo <id> ・ issue show ・ issue view)
5. やることが済んだとき (issue todo <id> --done <n>。着手中は --doing <n>。語の形に直る)
6. 課題に着手するとき (issue set <id> --state 着手。started が入る)
7. 課題が済んだとき (やることが全部済 ・ 報告元があれば先に issue confirm <id> → issue set <id> --state 済。closed が入る)
8. 片付ける (issue archive)
よくある失敗として、やることが残っていると済にできない ・ confirmed が false だと済にできない、を添える。

今ある動き (守るもの): 今の TOOLS-USAGE の節 (置き場 ・ README から案内する ・ 1 件の形 ・ 主なコマンド ・ 決定を記録する ・ 旧方式から移す) と、issue --help の副コマンド一覧 ・ 課題ファイルの形を、無くさない。節の並びと、help の先頭に足すだけにする。

## やること
- [未] 流れの各場面で、打つコマンドと起きることを、実装 (ops.ts ・ main.ts) と実機で確かめて書き出す
- [未] TOOLS-USAGE.html の issue の章の頭に、流れの節を足す (html2md で md を作り直す。更新日を直す)
- [未] issue --help の先頭に、流れの要約を足す。help の試験に、要約が出ることを足す (直す前の ❌Red を見る)
- [未] 実装のあとのレビュー (tools-review)。tools-w1 の worktree で書く (利用者の指示)
- [未] 試験が通ったあと、develop へ取り込む (利用者の指示を待つ)
