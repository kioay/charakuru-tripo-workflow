# Charakuru × Tripo Studio 私人工作流

用于在 Windows 上从角色原画制作 VRM，并在本地看板预览动作。这份非官方配置保存了 Studio 网格交换、按部件免费重试、后台任务衔接、身高调整和三种剑客动作的转换脚本。

## 安装与启动

已验证的环境为 Windows、PowerShell 7、Python 3.13 和 Node.js 24。看板要求 Node.js 22 或更高版本。准备一个较短的工作路径，然后运行以下命令。

```powershell
git clone https://github.com/kioay/charakuru-tripo-workflow.git
cd charakuru-tripo-workflow
python install.py
pwsh -NoLogo -NoProfile -File ./start.ps1
```

脚本从官方发布页下载固定版本的 ZIP，校验 SHA-256，在临时目录应用 `changes.json` 中的 17 个文件差异和 `additions/` 中的两个模块，最后写入 `Charakuru/`。重新安装时用新的检出目录。已有下列官方 ZIP 时，可以用本地文件完成安装。[Charakuru v2.0.0](https://github.com/nanocle/Charakuru/releases/tag/v2.0.0)

```powershell
python install.py "D:\Downloads\charakuru-2.0.0-2026-12-06T10-31-10-566Z.zip"
```

`start.ps1` 在后台以低优先级启动服务，打印进程号和看板地址。重复启动会复用同一目录下的服务。日志在 `local/`，默认入口为 [本机看板](http://127.0.0.1:8766/app/)。

默认数据目录为 `%APPDATA%\Charakuru`。另开测试实例时，在启动前设置独立的 `PORT` 和绝对路径 `CHARAKURU_DATA_DIR`，后续脚本也使用相同的环境变量。原有角色可从看板导入本机保存的 `.charakit` 项目。

## 从原画到动作测试

1. 在看板选择 Codex，导入原画，确认头部和身体各自的正、左、右、背四张视图。
2. 登录自己的 Tripo Studio。集成任务按需配置 Tripo Studio MCP。选择「请求 Studio 制作网格」后，在指向 `Charakuru/` 目录的 Codex 会话中说「继续」。智能体按 `Charakuru/AGENTS.md` 核对本地队列、角色和请求 ID。
3. 也可用「导入 / 导出」获取两组视图，在 Studio 导出无骨骼的 FBX 或每包仅含一个 FBX 的 ZIP。首次同时导入头和身体，可附上对应任务的详情页地址。
4. 需要重做时，在「Tripo 免费重试」选择头或身体。每次仅排队一个部件。智能体须核对原任务和 Studio 当次报价，仅在明确显示 0 积分时重试一次。看板核对请求、部件、原网格和回执中的积分值。费用不明或需要积分时，先向用户确认。
5. 确认网格和贴图后拼合头身，在「比例」阶段调整身高。继续绑定、检查权重与发辫衣摆、制作表情，最后生成带骨骼的 VRM 进入「动作测试」。这些步骤使用独立的 Blender 后台进程和 VRM Add-on for Blender，按角色检查和调整。详细依赖见安装后的 `Charakuru/README.zh-CN.md`。

进入 `Charakuru/` 后可用以下命令只读检查队列。后台执行约定写在 `AGENTS.md`，包括保留桌面焦点、键鼠和剪贴板，Blender 单任务最多用两个线程。

```powershell
node scripts/agent-session.mjs status http://127.0.0.1:8766
```

## 身高与动作脚本

以下命令均从仓库根目录运行。用看板 URL 里 `character=` 后面的角色 ID 替换 `c_1234abcd`。

在头、发、身体已经拼合且处于「比例」阶段时，先测量，再按需保存 180 cm 的等比缩放。

```powershell
node scripts/height.mjs c_1234abcd
node scripts/height.mjs c_1234abcd --apply
```

在完成 VRM 集成后，剑客步由本地脚本生成。两个斩击配置分别使用 Tripo 动作库的 `Fast Single Hand Sword Slash` 和 `Large Diagonal Sword Slash`。用自己账号已有的骨骼动作 GLB，分别放到 `local/quick.glb` 和 `local/diagonal.glb`。输入格式为 Animation Lab Motion、30 fps，分别为 30 帧和 90 帧。

```powershell
node scripts/motion.mjs c_1234abcd walk --register
node scripts/motion.mjs c_1234abcd quick ./local/quick.glb --register
node scripts/motion.mjs c_1234abcd diagonal ./local/diagonal.glb --register
```

省略 `--register` 可只做本地转换和试播，VRMA 输出到 `local/<角色 ID>/`。加上此参数会将通过脚底高度检查的动作登记到看板并输出预览链接。剑客步按角色匹配，两段斩击使用共享动作库。同名动作内容有变化时会停止写入。

动作参数按 180 cm 人形骨架及 `body_` 开头的蒙皮网格调校。更换骨架或鞋底形状后，需要复核脚底接触、步幅和衣摆穿插。

## 离线检查

安装后，用 Blender 5.2 或更高版本生成临时测试网格。以下示例假设 `blender` 在 PATH 中。

```powershell
blender --background --factory-startup --disable-autoexec --threads 2 --python-exit-code 1 --python tests/studio-fixtures.py
node tests/studio-smoke.mjs
```

测试使用独立数据目录和临时端口，覆盖四视图导出、FBX 与 ZIP 导入、免费重试排队、过期和付费回执拒绝、取消回滚及项目重新导入。Tripo 回执由测试数据模拟。

## 文件范围

此仓库仅供本人私下恢复工作流。官方套件及其原始许可与第三方声明由安装步骤取得。角色原画、模型、项目快照、Tripo 动作素材、账号凭据及任务记录由本机单独保管。使用套件时遵循原作者的许可条款。[Charakuru 许可](https://github.com/nanocle/Charakuru/blob/v2.0.0/LICENSE)
