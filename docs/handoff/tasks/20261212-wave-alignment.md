# 三维浪潮与三维链路 · 开发前核对

状态：2026-12-12 已核对需求和现状，等待用户确认。没有开始开发。
基线：6e016b535b17c5ba4acb7a20fbe2f4db9a382844 / release/unified-state-space
范围：仅交接记录。应用、服务、数据、用户工作区及旧方案保持原状。

## 用户指定的方向

- 保留白色原型与主系统配色。先接现有断面并统一 L1–L7，再按实际业务和数据验证 KES 是否需要重构。最终通过专门的导入界面保留来源关系。
- L0 网架只在链路出现，折叠全景后聚焦一条 L1 路径，保留下属分支。L1 厂架实例和 L2 设备或模块各用静态雷达。L3 每个根实例一张动态雷达，根与每个子对象各占一轴。L4 按业务目标组合接口。L5 对应字段和实体指标。L6 时间、空间并列。L7 一个时空聚合。
- 浪潮保留切实例、滑动推出、展开看数值和上下游追溯。链路无须展开雷达，点任意节点看全路径。两态均联动 A4G 左栏「所选节点」并可运行同一 KES，切换保留对象、时点、目标和进度。

## 本次核对与边界

- 浏览器可到 53513 公开页。未进入登录工作台。应用相对目录为 a4g_unified。wave/model.html 引用 system-graph.js 和 topology.js。前者在 L4 放接口，后者依赖 layer-model.js 的八层分类，网架从 1 起算，时间与空间分层。两处与新要求有差异。宿主见 src/frontend/src/components/UnifiedWorkspace.tsx、WaveStage.tsx，节点桥接见 wave/inspector-host.js，链路还在用本页详情。
- 只读核对 data/private/sections.sqlite3 的 batch、sheets 和明细。六份来源、47 张业务表对应 45 个 Domain 表名，分区状态为空。批次 Domain 摘要与指定压缩包一致。按 stationId 联结四类设备共 11 条，涉及 9 个发电厂。5 个同步机实例按设备键各关联三份模型参数。syn_state 未以这三份模型的模型 ID 命中独立时序，不能据此填入模块动态值。未重导 Excel。
- 依据用户指定的 domain-package(1).zip、bos_lib_proto.zip。后者 analysis_assessment_domain/power_flow.proto 中配置查询、计算提交和结果读取可归为潮流计算业务。仅核对声明，未运行 RPC。沿用已有业务分类核对，未做全量映射。
- 附件《2017 KES》§5–6 以输入已知为前提扩展已知集合，用目标相关性缩短组合。data/private/workbench-views/radar/index.html 的教学探索及 Recursive-Radar-V0.7-Goal-Driven (2).zip 的 README 使用目标分数和逐次重搜。wave/original-snapshot.js 当前检查时间或空间任一有效轴严格大于 60%。三者口径分开。新目标可选时间、空间、时空。达标口径待确认，不能以 K 的大小替代，也不能为达标改写源值。
- GitHub 分支回读 e23764c。Mac Git 解析远端域名失败，待同步。未触碰原有未跟踪目录。

## 恢复与复核

下一步：在发布根目录执行 python3 scripts/handoff.py resume，待用户确认 L1 根对象、L3 轴的读数与目标判据后再动工。先核实一条真实路径及切换，再扩展。
下列命令在发布根目录下只读检查表数、映射数和模型归属。预计返回 47、45 和 5。

```sh
sqlite3 -readonly a4g_unified/data/private/sections.sqlite3 "SELECT count(*),count(distinct json_extract(definition,'$.table')) FROM sheets; SELECT count(distinct s._element_id) FROM syn s JOIN syn_dynamic a USING(_element_id) JOIN syn_dynamic__2 b USING(_element_id) JOIN syn_dynamic__3 c USING(_element_id);"
```
