---
schema: 1
id: i261119-01-d5
title: 304: koffi が無い node での prepare-test の動き
parent: i261119-01
decided: 2026-12-06
chosen: C
---

## 案

- A: 終了コード 6 で『koffi が無い』と出して止める
- B: 古い tasklist・taskkill の版に落とす
- C: koffi (node) と bun:ffi (bun) の両方を使い、bun でも node でも Win32 の呼び出しで動くようにする

利用者の指示 (2026-12-06): koffi もしくは ffi で、bun でも node でも動くようにして。A (終了コード 6) と B (tasklist へ落とす) は採らない。
