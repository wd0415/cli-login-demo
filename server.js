#!/usr/bin/env node
// 模拟"授权服务"，监听 9000 端口。提供登录页 + 确认页。
// 真实环境这应该是 https://myapp.com，由第三方公司提供。

const http = require('http');
const url = require('url');
const crypto = require('crypto');

// state -> 授权码（用户点确认后生成）
const STORE = new Map();
// session_id -> username（用 cookie 维持）
const SESSIONS = new Map();

function readSession(req) {
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === 'session' && v) return SESSIONS.get(v);
  }
  return null;
}

function captureCookies(resHeaders, jar) {
  const sc = resHeaders['set-cookie'] || [];
  for (const line of sc) {
    const [pair] = line.split(';');
    const [k, v] = pair.split('=');
    if (k && v) jar[k.trim()] = v;
  }
}

function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => resolve(data));
  });
}

function pageHtml(body) {
  return `<!doctype html><meta charset=utf-8>
<style>body{font-family:system-ui;max-width:480px;margin:60px auto;padding:0 20px;color:#222}
button{padding:8px 16px;font-size:14px;cursor:pointer}
input[type=text]{padding:6px;font-size:14px}</style>
${body}`;
}

function renderLogin(res, state, callback) {
  const body = pageHtml(`
    <h2>登录（demo 授权服务）</h2>
    <form method=POST action=/login>
      <input type=hidden name=state value="${state}">
      <input type=hidden name=callback value="${callback}">
      <p><label>用户名 <input name=username autofocus></label></p>
      <p><button type=submit>登录</button></p>
    </form>
  `);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
}

function renderConfirm(res, user, state, callback, newSessionId) {
  if (newSessionId) {
    res.setHeader('Set-Cookie', `session=${newSessionId}; HttpOnly; Path=/`);
  }
  const body = pageHtml(`
    <h2>授权确认</h2>
    <p>你好 <b>${user}</b>，是否允许命令行工具访问你的账号？</p>
    <form method=POST action=/confirm>
      <input type=hidden name=state value="${state}">
      <input type=hidden name=callback value="${callback}">
      <p><button type=submit>确认登录</button></p>
    </form>
  `);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const u = url.parse(req.url, true);

  // GET /login — 登录页（已登录则跳到确认页）
  if (u.pathname === '/login' && req.method === 'GET') {
    const { state = '', callback = '' } = u.query;
    const user = readSession(req);
    if (user) return renderConfirm(res, user, state, callback);
    return renderLogin(res, state, callback);
  }

  // POST /login — 提交用户名
  if (u.pathname === '/login' && req.method === 'POST') {
    const body = await readBody(req);
    const form = new URLSearchParams(body);
    const username = (form.get('username') || '').trim();
    const state = form.get('state') || '';
    const callback = form.get('callback') || '';
    if (!username) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('username required');
    }
    const sessionId = crypto.randomBytes(16).toString('hex');
    SESSIONS.set(sessionId, username);
    return renderConfirm(res, username, state, callback, sessionId);
  }

  // GET /confirm — 确认页
  if (u.pathname === '/confirm' && req.method === 'GET') {
    const { state = '', callback = '' } = u.query;
    const user = readSession(req);
    if (!user) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end('not logged in');
    }
    return renderConfirm(res, user, state, callback);
  }

  // POST /confirm — 生成 code，302 到 CLI 的本机回调
  if (u.pathname === '/confirm' && req.method === 'POST') {
    const body = await readBody(req);
    const form = new URLSearchParams(body);
    const state = form.get('state') || '';
    const callback = form.get('callback') || '';
    const code = crypto.randomBytes(8).toString('hex');
    STORE.set(state, code);
    const target = `${callback}?code=${code}&state=${state}`;
    console.log(`[server] 用户确认，302 -> ${target}`);
    res.writeHead(302, { Location: target });
    return res.end();
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

server.listen(9000, '127.0.0.1', () => {
  console.log('[server] 授权服务已启动: http://localhost:9000');
});
