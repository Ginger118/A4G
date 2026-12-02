# 序流 A4G · 本地工作台

在六层三维图里选一条线路，可以查它的参数和指标来源。按「开始演示」，可以看工作台逐步取得断面功率、计算指标，并把每步输入与输出记在右侧。公开版自带合成线路和示例字典，整套流程可以在个人电脑上运行。第一次安装需要联网下载依赖。默认演示使用本地 SQLite，无需配置 Docker、DeepSeek 密钥或远程 BOS 账号。

## 1. 下载，找到正确的文件夹

在 GitHub 的这个版本点 **Code → Download ZIP** 并解压。打开其中的 **a4g_unified** 文件夹，确认能看见 `start.py`、`requirements.txt` 和 `src`。Windows 可以在此文件夹的地址栏输入 `powershell` 并回车；macOS 可以在终端输入 `cd `（末尾有空格），拖入此文件夹，再回车。后续命令都在这里执行。

如果使用 Git，可直接下载本次交付分支：

```sh
git clone --branch release/unified-state-space https://github.com/Ginger118/A4G.git
cd A4G/a4g_unified
```

## 2. 首次安装并启动

先安装 **Python 3.12** 和 **Node.js 22.12 或以上的 22.x，或 Node.js 24**。Node.js 自带 npm。下面选自己的系统，逐行执行。一行报错就先处理这一行，首次安装可能需要几分钟。

**Windows 10/11 · PowerShell**

```powershell
py -3.12 --version
node --version
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd --prefix src/frontend ci
npm.cmd --prefix src/frontend run build
.\.venv\Scripts\python.exe start.py
```

**macOS 或 Linux · 终端**

```sh
python3.12 --version
node --version
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm --prefix src/frontend ci
npm --prefix src/frontend run build
.venv/bin/python start.py
```

看到本机地址后，保持终端开着，用浏览器打开工作台。选择 **进入工作台 → 演示账号登录 → 登录**。页面会填好体验账号。登录后可选择使用或跳过引导。[打开本机工作台](http://127.0.0.1:53513/)

**以后再启动**只需要在相同文件夹运行最后一行。停止时，在运行服务的终端按 **Ctrl+C**。本机账号、上传文件和任务保存在此文件夹的 `.runtime/` 中。

## 3. 五分钟走完一次验收

建议按下面的顺序第一次验收。三维演示和优化各有自己的固定样本，比较结果时请使用同一项的输入。

| 步骤 | 在哪里操作 | 应该看到什么 |
| --- | --- | --- |
| ① 服务与登录 | 浏览器打开健康页，再登录工作台 | 健康页包含 `"status":"ok"`。登录后左侧能进入「BOS 数据库」和「统合编排」。[健康页](http://127.0.0.1:53513/api/health) |
| ② 查字典 | 进入「BOS 数据库」，在「数据模型」切换实体优先、分层优先，再切换「接口模型」 | 同一个给定限值字段可从两种目录找到。接口页能查到示例读数动作，以及哪个字段属于输入或输出。 |
| ③ 看一个节点 | 在「统合编排」点线路实体指标，再沿右侧「下游去向」进入「空间聚合」 | 原图展开一个雷达。开始前，首断面参考的最大限值比、平均限值比、越限占比分别为 **88%、83.3%、0%**。 |
| ④ 跑完整演示 | 点「复位视图」，选「全部指标」，在目标条件里留空阈值，点「开始演示」 | 绿点沿连接移动，右上角 K 从 **4 增至 20**。右栏第 8 步是「合并时空统计」。可展开各步输入输出，在「记录与产物」复看。 |
| ⑤ 生成报告 | 在右栏「任务」保留默认线路目标，选择「特殊算法」，点「开始业务任务」，在「排序」点「运行至结束」 | 依次读取有功、读取给定限值、计算、生成图表及 PDF。「记录与产物」可打开或下载 PNG 和 PDF。 |
| ⑥ 跑一次优化 | 用全新样例库，在图上方点「优化」，使用默认单线调节上限 20 MW、目标 100%，运行优化 | 默认快照的最大限值比从 **115.00%** 降到 **96.59%**，超过给定限值的线路从 **2 条** 降到 **0 条**。改过本机快照后，结果会随输入变化。 |

**怎么读雷达。** 对一个线路样本，限值比是有功绝对值除以正的给定有功限值，再乘 100%。例如 115 MW ÷ 100 MW = 115%。演示结束后，空间聚合取同一时刻的三条线路，时间聚合取指定线路的三个时刻，时空聚合取全部九个样本。最终时空雷达三轴依次是 **115%、93.4%、22.2%**；最后一项表示 9 个样本中有 2 个超过给定限值。图上的 **K** 数已经取得的数据条目。「目录 1 项」数某根轴下的字段定义。两个数都没有 MW 单位。

## 4. 用命令自动检查

在应用文件夹打开**第二个终端**，先完成上面的安装与前端构建。验收脚本使用临时数据库，做完会退出。它检查登录、字典、八步演示、优化以及图表和 PDF。

| 系统 | 一次验收 | 前端消息流测试 |
| --- | --- | --- |
| Windows PowerShell | `.\.venv\Scripts\python.exe verify_public.py` | `npm.cmd --prefix src/frontend run test:stream` |
| macOS / Linux | `.venv/bin/python verify_public.py` | `npm --prefix src/frontend run test:stream` |

全部通过时，验收脚本返回成功，消息流测试显示 3 项通过。有失败时，请保留第一条出错的命令及其完整提示。

## 5. 常见卡点

| 遇到的情况 | 怎么处理 |
| --- | --- |
| Windows 提示找不到 `py`，或找不到 3.12 | 安装 Python 3.12 和 Python 启动器，重新打开 PowerShell。先让 `py -3.12 --version` 显示 3.12.x。 |
| PowerShell 提示不允许运行脚本 | 使用上面的 `npm.cmd`，直接运行 `.venv\Scripts\python.exe`。这样可以跳过激活脚本。 |
| 提示找不到 `start.py` 或 `requirements.txt` | 检查当前文件夹。Windows 用 `dir`，macOS/Linux 用 `ls`。找到含这两个文件的 `a4g_unified` 再执行。 |
| Linux 创建虚拟环境时提示缺少 `ensurepip` | 安装发行版中与 Python 3.12 对应的 venv 组件，然后重做创建虚拟环境这一步。 |
| 提示缺少前端或页面显示旧版 | 依次重跑 `npm --prefix src/frontend ci` 和 `npm --prefix src/frontend run build`，浏览器刷新。Windows 把 `npm` 写成 `npm.cmd`。 |
| 浏览器连接被拒绝 | 回到启动服务的终端查看它是否已退出。重新运行启动命令，等待出现本机地址，再打开健康页。 |
| 提示 53513 已占用 | 先看健康页。如果要用另一个端口，在启动命令末尾加 `--port 53514`，浏览器地址也改为 53514。 |
| 想试在线对话 | 停止当前服务，在启动命令末尾加 `--live`；按提示输入自己的 DeepSeek API 密钥。在线对话会向模型服务发送请求，本地演示验收可以独立完成。 |

公开版随附产品代码、合成算例和小型字段与接口字典。真实 BOS 的项目数据、完整字典、生产 RPC 载荷及电网安全判据需在获准的本地环境分别核验。
