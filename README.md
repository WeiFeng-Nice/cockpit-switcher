# Cockpit Switcher（Cockpit 切号助手）

在 Mira 桌面端内直接查看 [Cockpit Tools](https://github.com/jlcodes99/vscode-antigravity-cockpit) 管理的 Antigravity 多账号剩余额度、一键切换到指定账号或当前剩余额度最高的账号，并立即同步刷新 Mira 的账号与额度缓存。

## 主要功能

- **右边栏实时额度徽标**：固定到右边栏后显示当前激活账号的 Gemini 5h 剩余额度百分比，悬停展示当前账号、5h/7d 剩余额度与号池数量。
- **多账号额度总览与推荐排序**：支持按 Gemini 或 Claude 额度池排序，自动标记当前激活账号与推荐切换账号，支持一键在线刷新最新额度。
- **静默切号 + 即时同步 Mira**：支持切换到指定账号或一键切到剩余额度最高的账号，切号后立即调用本机 `mirasim ui-cli` 刷新 Mira 缓存。
- **内置 Agent 技能**：附带 `cockpit-account-switch` 技能，可在对话中直接让助手查询号池额度或执行切号。

## 运行环境与前置条件

- 仅支持桌面端本机运行（Windows / macOS / Linux），需要本机已安装 Node.js 与 Cockpit Tools 桌面端（且运行中）。
- 可通过环境变量 `COCKPIT_CLI_PATH` 指定 `cockpit-cli` 路径（未设置时自动探测常见安装位置或 `PATH`）。
- 在 Cockpit Tools 中请保持「为 CLI 使用独立登录」未勾选，以确保 `agy` CLI 跟随共享登录切号。

## 权限与安全说明

本插件声明了 `host:service` 权限，用于在本地按需启动 MCP 服务 `cockpit-bridge`（`bridge.cjs`），暴露 4 个工具：

- `snapshot`（只读，`writes: false`）：调用本地 `cockpit-cli` 与 `mirasim ui-cli` 读取账号列表、剩余额度及 Mira 当前激活账号。
- `refresh_mira`（只读，`writes: false`）：调用 `mirasim ui-cli accounts --agent antigravity --fresh` 刷新 Mira 的实时额度缓存。
- `switch_account`（写入，`writes: true`）：调用 `cockpit-cli account switch` 切换到用户指定的账号，随后刷新 Mira 缓存。
- `switch_best`（写入，`writes: true`）：按所选额度池挑出剩余额度最高的账号并执行切换与刷新。

**为什么需要 `host:service`**：插件沙箱无法直接调用本机安装的 `cockpit-cli` 和 `mirasim ui-cli`，必须通过本地服务桥接。插件不直接读取、复制或篡改任何 OAuth 令牌或本地凭据文件，不发起额外网络请求，全部操作均通过 `execFile`（`shell: false`）调用官方 CLI 完成。
