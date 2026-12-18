---
schema: 1
id: i261218-02
title: issue の出力の固定試験の stats-json が、日付が変わると落ちる (golden の until が実行日)
group: 運用
created: 2026-12-18
closed: 2026-12-18 16:53
---

## やること

- [済] 試験の args に --until を固定して渡し、golden の日付に依存しない形にする (直し方は 1 つ。tools/40_test/run-issue-output-tests.ts の stats-json。golden は期待値を先に手で書く)
- [済] 同じ形 (実行日が出力に入る golden) がほかの試験に無いか一覧にする

## 状況

2026-12-18 16:25 の全件 (昼に手で流した分) で bun・node の stats-json が NG。golden の until が 2026-12-16 で、stats の until の既定は実行日のため、日が変わると必ず落ちる (確かめた: golden の先頭の until と、今の issue stats --json の until=2026-12-18 の違い)。golden は commit 0449efe (12/16) で更新されていた。12/12 夜の全件は通っていた。

## 対応

- tools/40_test/run-issue-output-tests.ts の stats-json の args に `--until 2026-12-16` を足した (golden は変えていない)。bun・node とも 30 件 OK / 0 件 NG を確認 (12/18 16:3x)。直す前の ❌ は、上の 16:25 の全件の結果 (同じ試験が NG)。
- 同じ形の確認: `stats` を呼ぶ試験はほかに run-issue-done-tests.ts だけ。そこは since・until を渡すか、until の既定を今日と照らす形 (275 行) で、golden を持たない。全件 (16:25) でも通っていた。
