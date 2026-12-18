// src/server/router.js — 轻量 HTTP 路由 + JSON 响应/静态托管
const fs = require('fs');
const path = require('path');

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || `HTTP_${status}`;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, handler) {
    const keys = [];
    const regex = new RegExp('^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }).replace(/\//g, '\\/') + '$');
    this.routes.push({ method: method.toUpperCase(), pattern, regex, keys, handler });
    return this;
  }
  get(p, h) { return this.add('GET', p, h); }
  post(p, h) { return this.add('POST', p, h); }
  patch(p, h) { return this.add('PATCH', p, h); }
  put(p, h) { return this.add('PUT', p, h); }
  delete(p, h) { return this.add('DELETE', p, h); }

  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => {
        try { params[k] = decodeURIComponent(m[i + 1]); } catch (e) { params[k] = m[i + 1]; }
      });
      return { route: r, params };
    }
    return null;
  }
}

function readBody(req, limitBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const transfer = req.headers['transfer-encoding'] != null;
    const hasLen = Number(req.headers['content-length'] || 0) > 0;
    if ((hasLen || transfer) && !ct.startsWith('application/json')) {
      req.resume();
      reject(new HttpError(415, 'Content-Type 必须为 application/json'));
      return;
    }
    let size = 0;
    let rejected = false;
    const chunks = [];
    req.on('data', chunk => {
      if (rejected) return;
      size += chunk.length;
      if (size > limitBytes) {
        rejected = true;
        reject(new HttpError(413, '请求体过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      if (!chunks.length) return resolve(null);
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve(null);
      try { resolve(JSON.parse(text)); }
      catch (e) { reject(new HttpError(400, '请求体不是合法 JSON')); }
    });
    req.on('error', e => { if (!rejected) reject(e); });
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj, (k, v) => (typeof v === 'bigint' ? Number(v) : v));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function ok(res, data, meta) {
  sendJson(res, 200, meta !== undefined ? { ok: true, data, meta } : { ok: true, data });
}

function fail(res, status, message, code) {
  sendJson(res, status, { ok: false, error: { code: code || `HTTP_${status}`, message } });
}

function parseQuery(url) {
  const out = {};
  for (const [k, v] of url.searchParams.entries()) out[k] = v;
  return out;
}

/** 静态文件托管（web/dist）+ SPA fallback */
function createStaticHandler(distDir) {
  const root = path.resolve(distDir);
  return function serveStatic(req, res, pathname) {
    if (!fs.existsSync(root)) return false;
    let rel;
    try { rel = decodeURIComponent(pathname); } catch (e) { return false; }
    if (rel === '/' || rel === '') rel = '/index.html';
    if (rel.includes('..')) return false;
    let file = path.join(root, rel);
    if (!file.startsWith(root)) return false;
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      // 静态资源 404，路由回退 index.html
      if (path.extname(rel)) return false;
      file = path.join(root, 'index.html');
      if (!fs.existsSync(file)) return false;
    }
    const ext = path.extname(file).toLowerCase();
    const data = fs.readFileSync(file);
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (rel.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    else headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(data);
    return true;
  };
}

module.exports = { Router, HttpError, readBody, sendJson, ok, fail, parseQuery, createStaticHandler };
