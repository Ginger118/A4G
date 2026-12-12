# 同步发电机三层设计 · 2026-12-12

基线：9779671a4d1b0f9860355ea659164d87e6fd3692 / release/unified-state-space

状态：文档已完成。用户确认 L1 厂站与实例、L2 组件模型、L3 动态聚合。见[设计说明](../../A4G同步发电机三层建模.md)。只读复核时点 1 两台机各有 p 和 v，零值有记录。未修改应用与数据，无新快照。组件时序和仿真回写未验收。
在 release_work/a4g 运行 python3 scripts/handoff.py resume 后用本机私有库复核，应有四行。

```sh
sqlite3 -readonly a4g_unified/data/private/sections.sqlite3 "SELECT name,field,value FROM syn_state WHERE name IN ('syn1','syn2') AND field IN ('p','v') AND 1 BETWEEN first_tick AND last_tick ORDER BY name,field"
```
