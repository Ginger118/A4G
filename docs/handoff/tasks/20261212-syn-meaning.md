# 同步发电机实例与模型 · 2026-12-12

基线：9f6a45d4c18a3fe6ee2299b9f1ad4190f771a9bb / release/unified-state-space

状态：解释核对完成，无代码或数据修改。用户询问场站、设备、六阶模型、励磁与稳定器的关系及选择器语义。
本次只读 SQLite 联查得到五条同步机记录。前两条归属不同厂站、接入不同母线，三类组件模型名称一致。六阶指本体数学模型阶数。wave/layers.js 的 picker 和 activate 切换选中节点。原版视图另见 a4g_unified/docs/original-frame/操作手册.md。
目录 modeling-catalog.json 中两个示例同有五个角色。目录的 SI、FVF+ 和断面的 PSS2、AVR3 不推定等价。未做浏览器复测或现场资产核验。远端 DNS 失败，待推。
复验从 release_work/a4g 运行 python3 scripts/handoff.py resume 后在持有本机断面时执行

```sh
sqlite3 -readonly a4g_unified/data/private/sections.sqlite3 "SELECT s.name,p.name,b.name,d.模型名,e.模型名,f.模型名 FROM syn s JOIN power_station p ON p.elementId=s.stationId JOIN bus b ON b.elementId=s.busId JOIN syn_dynamic d ON s.elementId=d.设备ID JOIN syn_dynamic__2 e ON s.elementId=e.设备ID JOIN syn_dynamic__3 f ON s.elementId=f.设备ID ORDER BY s.name"
```
