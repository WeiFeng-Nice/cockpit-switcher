---
name: cockpit-account-switch
description: 通过 Cockpit Tools 官方 CLI 查看 Antigravity 多账号额度、静默切换账号并同步刷新 Mira。用户询问还有哪个 Antigravity 号有额度、要求切换 Antigravity 账号或额度见底换号时使用。
---

# Cockpit 切号助手（Mira ↔ Cockpit Tools）

当用户需要查询 Antigravity 多账号池剩余额度，或切换到一个剩余额度更高的 Antigravity 账号时，优先使用本插件提供的 `cockpit-bridge` MCP 工具：

1. **查看所有账号与当前 Mira 激活账号**：调用 `snapshot`（需要实时在线拉取最新数据时传 `{"refresh": true}`）。
2. **切到指定账号**：调用 `switch_account`，传入 `{"accountId": "<id 或邮箱>"}`——会自动通过 Cockpit Tools 官方 CLI 静默切号，并立即调用 `mirasim ui-cli` 刷新 Mira 缓存。
3. **一键切到当前最满账号**：调用 `switch_best`（如需强制避开当前账号，传 `{"excludeCurrent": true}`）。
4. **仅刷新 Mira 缓存**：调用 `refresh_mira`。

## 注意事项
- 切号后立即对**新开的 Antigravity 会话**生效；已经打开的旧 ACP 会话仍运行在旧账号进程中，提醒用户新开会话窗格即可。
- Cockpit Tools 中必须保持 **「为 CLI 使用独立登录」未勾选**，否则 `agy` CLI 不会跟随共享登录切号。
- 严禁直接读取、复制或篡改任何 OAuth 令牌或本地凭据文件，全部操作严格通过官方 CLI 工具完成。
