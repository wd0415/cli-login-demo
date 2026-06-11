#!/usr/bin/env node
// 最小 demo：CLI 通过"本地回调"完成网页登录。
// 流程：CLI 起本地 HTTP 服务 -> 打印授权 URL -> 用户在浏览器完成登录+确认
//      -> 网页 302 重定向到 CLI 的本机端口 -> CLI 收到 code -> 校验 state -> 存 token

const http = require('http');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const os = require('os');

const AUTH_PROVIDER = 'http://localhost:9000';
const TOKEN_FILE = path.join(os.homedir(), '.cli-login-demo', 'token');
const TIMEOUT_MS = 120_000;

function randomState() {
  return crypto.randomBytes(16).toString('hex');
}

function login() {
  const state = randomState();
  let resolveDone;
  const done = new Promise(r => { resolveDone = r; });

  // 1. 在本机起一个临时 HTTP server，端口由 OS 分配
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('not found');
    }
    const code = url.searchParams.get('code');
    const gotState = url.searchParams.get('state');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>登录完成</h2><p>可以关闭这个标签页，回到终端。</p>');
    resolveDone({ code, state: gotState });
  });

  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    const callback = `http://127.0.0.1:${port}/callback`;
    const authUrl = `${AUTH_PROVIDER}/login?state=${state}&callback=${encodeURIComponent(callback)}`;
    console.log(`[cli] 本地回调服务已启动: ${callback}`);
    console.log(`[cli] 请在浏览器打开:\n      ${authUrl}\n`);
  });

  // 2. 等回调或超时
  const timeout = new Promise(r => setTimeout(() => r(null), TIMEOUT_MS));

  Promise.race([done, timeout]).then(result => {
    server.close();
    if (!result) {
      console.error('[cli] 超时：未收到浏览器回调');
      process.exit(1);
    }
    if (result.state !== state) {
      console.error(`[cli] state 不匹配: 期望 ${state} 收到 ${result.state}`);
      process.exit(1);
    }
    // 真实场景：CLI 拿 code 走一次服务端到服务端的请求去 /oauth/token 换 access_token。
    // demo 里直接把 code 当 token 存。
    fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
    fs.writeFileSync(TOKEN_FILE, result.code);
    console.log(`[cli] 登录成功，token 已保存到 ${TOKEN_FILE}`);
  });
}

function whoami() {
  if (!fs.existsSync(TOKEN_FILE)) {
    console.log('[cli] 未登录。请先运行: node cli.js login');
    return;
  }
  const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  console.log(`[cli] 已登录。token = ${token}`);
  console.log(`[cli] (token 来源: ${TOKEN_FILE})`);
}

const cmd = process.argv[2] || 'help';
if (cmd === 'login') login();
else if (cmd === 'whoami') whoami();
else console.log('用法: node cli.js {login|whoami}');
