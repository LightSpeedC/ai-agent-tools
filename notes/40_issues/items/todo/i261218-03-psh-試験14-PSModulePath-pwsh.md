---
schema: 1
id: i261218-03
title: psh の試験 14 「--pwsh は PSModulePath を外さない」が、12/18 の全件で落ちた (原因は未確認)
group: 運用
created: 2026-12-18
---

## やること

- [未] 落ちた理由を調べる (pwsh 7.6.11 での PSModulePath の出方。印 (marker) が出力のどこにも無かった。見込み: pwsh 側の PSModulePath の扱いの違い。確かめていない)
- [未] 昼の手動の流し方 (psh 越しの Bash) と、夜のタスクの流し方で結果が違うかを比べる
- [未] 直す (試験の期待か、psh の動きか。調べてから決める。判断が要るかもしれない)

## 状況

2026-12-18 16:25 の全件で psh (bun・node・exe・bun・exe・node) の 4 本が、試験 14 の 1 件だけ NG (成功 60 件・失敗 1 件)。出力の先頭 200 字は C:\\Users\\...\\Documents\\PowerShell\\Modules;... で始まり、印は含まれなかった。12/12 夜の全件は通っていた。記録は tools/40_test/ の全件の出力 (背面コマンド bmzghy98g)。
