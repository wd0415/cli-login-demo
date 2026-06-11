# CLI 网页登录 Demo

最小可运行示例，展示 CLI 工具如何"知道"用户在网页上完成了登录。

## 文件

- `server.js` — 模拟"授权服务"（监听 9000）
- `cli.js` — 模拟"CLI 工具"，提供 `login` / `whoami` 两个子命令
- `test.js` — 自动化测试脚本，模拟浏览器走完整个流程

## 手工运行

两个终端：

```bash
# 终端 1
node server.js

# 终端 2
node cli.js login
# 打印出 http://localhost:9000/login?state=xxx&callback=http://127.0.0.1:PORT/callback
# 浏览器里完成登录 + 点确认，CLI 会自己收到回调
node cli.js whoami
```

## 自动化测试

```bash
node test.js
```

## 原理

1. CLI 启动时在本机 `127.0.0.1` 随机端口起一个 HTTP server。
2. CLI 把 `state`（一次性随机串）和 `callback`（指回自己刚起的端口）作为 URL 参数交给用户。
3. 用户在浏览器里登录、点确认。
4. 授权服务把浏览器 302 重定向到 `callback?code=...&state=...`。
5. 浏览器访问 `127.0.0.1:PORT` —— 也就是 CLI 自己起的 server。
6. CLI 校验 state 后用 code 换 token，存盘。

下次 CLI 启动只需要读 `~/.cli-login-demo/token`，就知道用户已经登录过。
