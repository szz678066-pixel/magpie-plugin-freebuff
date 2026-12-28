# magpie-plugin-freebuff

[magpie](https://usemagpie.ai) 插件：接入 **Freebuff**（CodebuffAI，freebuff.com）免费模型，全自动浏览器登录。

## 功能

- **登录方式**：authorize 时自动向登录中转申请授权码并打开**独立的一次性 Chrome 窗口**，你在窗口内登录 freebuff.com 后插件自动轮询换取 token，无需手动粘贴。
- **协议**：OpenAI 兼容（`/v1/chat/completions`），上游 `https://www.codebuff.com`。
- **内置模型**：官方目录 23 条（MiMo、DeepSeek V4 系列、GPT-6 Luna/Sol/Terra、Gemini 4 Argon、GLM 5.x、Kimi K3、Claude Fable 等，context 200k），自动跳过上游已暂停的模型。
- **agent-run 生命周期**：每请求 START → 推理 → FINISH，不缓存 runId。
- **工具调用**：wire 层加 `mcp__` 前缀、返回时还原一层；自动注入/过滤上游签名工具 `decide`，不泄漏给客户端。
- **错误语义**：上游 410/403/429 等以带状态码的 Response 返回（含 retry-after），方便 magpie 与客户端正确处理。

## 安装

```bash
magpie plugin add github:szz678066-pixel/magpie-plugin-freebuff
```

## 特性

- 每次登录都会打开**全新的临时 profile 独立 Chrome 窗口**（用完自动清理）。
- token 校验走 `GET /api/v1/me`。
- 仅在本地存储 token，无任何遥测。

## License

MIT
