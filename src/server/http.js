// src/server/http.js — HTTP 服务入口（API + 静态托管 + 可选 Token 认证）
const http = require('http');
const path = require('path');
const { Router, HttpError, readBody, ok, fail, parseQuery, createStaticHandler } = require('./router');
const { registerRoutes } = require('./routes');
const { hostAllowed, originAllowed } = require('./security');

const PUBLIC_PATHS = new Set(['/api/health', '/api/status', '/api/auth/login']);

function createHttpServer({ ctx, services, webDist }) {
  const router = new Router();
  registerRoutes(router, { ctx, services });
  const serveStatic = createStaticHandler(webDist || path.join(__dirname, '..', '..', 'web', 'dist'));
  const config = ctx.config || {};

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      if (!hostAllowed(req, config)) {
        fail(res, 403, 'Host 不被允许', 'FORBIDDEN_HOST');
        return;
      }
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch (e) {
      fail(res, 400, '请求地址不合法', 'BAD_REQUEST');
      return;
    }
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!pathname.startsWith('/api/')) {
      if (method === 'GET' || method === 'HEAD') {
        try {
          if (serveStatic(req, res, pathname)) return;
        } catch (e) { /* fallthrough 404 */ }
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    try {
      // 跨站写请求防护：浏览器带来的 Origin 必须同源/本机
      if (!['GET', 'HEAD'].includes(method) && !originAllowed(req.headers.origin, req, config)) {
        fail(res, 403, 'Origin 不被允许', 'FORBIDDEN_ORIGIN');
        return;
      }

      // 认证（默认本机关闭；局域网/非回环地址开启）
      const authService = services.authService;
      if (authService && authService.required && !PUBLIC_PATHS.has(pathname)) {
        if (!authService.authenticateRequest(req, url)) {
          fail(res, 401, '需要访问 Token 认证', 'UNAUTHORIZED');
          return;
        }
      }

      const matched = router.match(method, pathname);
      if (!matched) {
        fail(res, 404, `未找到接口 ${method} ${pathname}`, 'NOT_FOUND');
        return;
      }

      let body = null;
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        const hasBody = Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'] != null;
        if (hasBody) body = await readBody(req);
      }
      const data = await matched.route.handler({
        req, res, url,
        params: matched.params,
        query: parseQuery(url),
        body,
      });
      if (res.writableEnded) return;
      if (data !== undefined) ok(res, data);
      else if (!res.headersSent) ok(res, null);
    } catch (e) {
      if (res.headersSent) { try { res.end(); } catch (e2) { /* ignore */ } return; }
      if (e instanceof HttpError) {
        fail(res, e.status, e.message, e.code);
      } else {
        const msg = e && e.message ? e.message : String(e);
        ctx.logger && ctx.logger.warn(`API ${method} ${pathname} 失败: ${msg}`);
        try {
          ctx.store && ctx.store.jobs && ctx.store.jobs.logAudit({ kind: 'api', name: `${method} ${pathname}`, status: 'error', detail: { error: msg } });
        } catch (e2) { /* ignore */ }
        const internal = e instanceof TypeError || e instanceof ReferenceError || /SQLITE|not a function|is not defined|Cannot read/i.test(msg);
        const status = internal ? 500 : 400;
        fail(res, status, status === 500 ? '服务器内部错误' : msg, status === 400 ? 'BAD_REQUEST' : 'INTERNAL_ERROR');
      }
    }
  });

  server.keepAliveTimeout = 31000;
  server.requestTimeout = 120000;
  return server;
}

module.exports = { createHttpServer };
