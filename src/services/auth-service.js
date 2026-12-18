// src/services/auth-service.js — 可选局域网/非本机访问 Token 认证
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function isLoopbackHost(host) {
  return !host || host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function isAuthRequired(config) {
  const s = (config && config.server) || {};
  if (s.lanEnabled) return true;
  if (s.host && !isLoopbackHost(s.host)) return true;
  return false;
}

function createAuthService(config, logger) {
  const required = isAuthRequired(config);
  let token = (config.server && config.server.authToken) || '';
  if (required && !token) {
    token = crypto.randomBytes(24).toString('hex');
    if (config.server) config.server.authToken = token;
    let written = false;
    try {
      if (config.__path) {
        const tmp = `${config.__path}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.mkdirSync(path.dirname(config.__path), { recursive: true });
        fs.writeFileSync(tmp, JSON.stringify(withoutInternal(config), null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, config.__path);
        try { fs.chmodSync(config.__path, 0o600); } catch (e) { /* ignore */ }
        written = true;
      }
    } catch (e) { /* ignore */ }
    if (logger) {
      if (written) logger.warn('已自动生成局域网访问 Token 并写入 config.json');
      else logger.warn('已生成局域网访问 Token，但写入 config.json 失败，请手动保存该 Token');
    }
  }
  if (!required) {
    // 本机模式允许配置 token（若用户配置了仍可校验？按设计不校验）
  }

  function extractToken(reqOrHeaders, url) {
    const headers = reqOrHeaders && reqOrHeaders.headers ? reqOrHeaders.headers : (reqOrHeaders || {});
    const auth = headers.authorization || headers.Authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    const cookie = headers.cookie || '';
    const m = String(cookie).match(/(?:^|;\s*)ths_wb_token=([^;]+)/);
    if (m) {
      try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
    }
    if (url && url.searchParams) {
      const q = url.searchParams.get('token');
      if (q) return q;
    }
    return '';
  }

  function verifyToken(t) {
    if (!required) return true;
    if (!token || !t) return false;
    const a = Buffer.from(String(t));
    const b = Buffer.from(String(token));
    if (a.length !== b.length) return false;
    try { return crypto.timingSafeEqual(a, b); } catch (e) { return false; }
  }

  function authenticateRequest(req, url) {
    if (!required) return true;
    return verifyToken(extractToken(req, url));
  }

  function checkLogin(inputToken) {
    return verifyToken(inputToken);
  }

  return {
    required, token,
    authenticateRequest, checkLogin, verifyToken, extractToken,
  };
}

function withoutInternal(config) {
  const out = JSON.parse(JSON.stringify(config));
  delete out.__root;
  delete out.__path;
  return out;
}

module.exports = { createAuthService, isAuthRequired, isLoopbackHost };
