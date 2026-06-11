#!/usr/bin/env node
// 自动化测试：用脚本模拟浏览器走完整个登录流程，验证 CLI 收到回调并写 token。
// 不需要真的开浏览器。

const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const DEMO = __dirname;
const TOKEN_FILE = path.join(os.homedir(), '.cli-login-demo', 'token');

function killTree(p) {
  try { process.kill(-p.pid); } catch {}
  try { p.kill(); } catch {}
}

function startNode(script, label) {
  const [file, ...extra] = script.split(' ');
  const p = spawn('node', [path.join(DEMO, file), ...extra], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });
  p.stdout.on('data', d => process.stdout.write(`[${label}] ${d}`));
  p.stderr.on('data', d => process.stderr.write(`[${label} err] ${d}`));
  return p;
}

function waitForPort(port, timeout = 5000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: '/', timeout: 500 }, res => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeout) return reject(new Error(`port ${port} not ready`));
        setTimeout(tryOnce, 100);
      });
      req.end();
    };
    tryOnce();
  });
}

function httpReq({ host, port, path, method = 'GET', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path, method, headers }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

(async () => {
  // 清理旧的 token
  try { fs.unlinkSync(TOKEN_FILE); } catch {}
  console.log('--- start server ---');
  const server = startNode('server.js', 'server');
  await waitForPort(9000);
  console.log('--- server ready ---\n');

  console.log('--- start cli ---');
  let authUrl = null;
  const cli = startNode('cli.js login', 'cli');
  // 重新订阅 stdout 用于抓 URL
  const cliReady = new Promise(resolve => {
    cli.stdout.on('data', d => {
      const s = d.toString();
      const m = s.match(/state=([a-f0-9]+)&callback=([^&\s]+)/);
      if (m && !authUrl) {
        authUrl = { state: m[1], callback: decodeURIComponent(m[2]) };
        resolve();
      }
    });
  });
  await Promise.race([cliReady, new Promise((_, r) => setTimeout(() => r(new Error('cli did not print URL')), 5000))]);
  console.log(`\n[test] 捕获到 authUrl: state=${authUrl.state} callback=${authUrl.callback}\n`);

  // 模拟浏览器：带 cookie jar 走登录 + 确认
  const jar = {};
  const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

  // 1. GET /login（拿 session cookie）
  let r = await httpReq({
    host: '127.0.0.1', port: 9000,
    path: `/login?state=${authUrl.state}&callback=${encodeURIComponent(authUrl.callback)}`,
    headers: jar.Cookie ? { Cookie: cookieHeader() } : {},
  });
  captureCookies(r.headers, jar);
  console.log(`[test] GET /login -> ${r.status}`);

  // 2. POST /login（提交用户名）
  const loginBody = new URLSearchParams({
    username: 'alice', state: authUrl.state, callback: authUrl.callback,
  }).toString();
  r = await httpReq({
    host: '127.0.0.1', port: 9000, method: 'POST', path: '/login',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(loginBody),
      Cookie: cookieHeader(),
    },
    body: loginBody,
  });
  captureCookies(r.headers, jar);
  console.log(`[test] POST /login -> ${r.status}`);

  // 3. POST /confirm（生成 code，302 到 CLI 的本机端口）
  const confirmBody = new URLSearchParams({ state: authUrl.state, callback: authUrl.callback }).toString();
  r = await httpReq({
    host: '127.0.0.1', port: 9000, method: 'POST', path: '/confirm',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(confirmBody),
      Cookie: cookieHeader(),
    },
    body: confirmBody,
  });
  console.log(`[test] POST /confirm -> ${r.status}, Location: ${r.headers.location}`);

  // 4. 模拟浏览器跟着 302 去访问 CLI 的本地 server
  const cbUrl = new URL(r.headers.location);
  r = await httpReq({
    host: cbUrl.hostname, port: cbUrl.port, path: cbUrl.pathname + cbUrl.search,
  });
  console.log(`[test] GET ${cbUrl.pathname} -> ${r.status}`);

  // 等 CLI 进程退出
  const exitCode = await new Promise(resolve => cli.on('exit', code => resolve(code)));
  console.log(`[test] cli exited with code ${exitCode}`);

  // 验证
  if (!fs.existsSync(TOKEN_FILE)) {
    console.error(`\n[test] ✗ token 文件未生成: ${TOKEN_FILE}`);
    killTree(server); process.exit(1);
  }
  const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  console.log(`\n[test] ✓ token 文件已生成: ${TOKEN_FILE}`);
  console.log(`[test] ✓ token = ${token}`);

  // 跑 whoami 验证持久化
  console.log('\n--- run cli.js whoami ---');
  await new Promise(resolve => {
    const p = startNode('cli.js whoami', 'whoami');
    p.on('exit', () => resolve());
  });

  killTree(server);
  console.log('\n[test] ✓ 全部通过');
})().catch(err => {
  console.error('[test] ✗ 失败:', err);
  process.exit(1);
});

function captureCookies(headers, jar) {
  const sc = headers['set-cookie'] || [];
  for (const line of sc) {
    const [pair] = line.split(';');
    const [k, v] = pair.split('=');
    if (k && v) jar[k.trim()] = v;
  }
}
