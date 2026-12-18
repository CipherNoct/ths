// src/server/security.js — Host/Origin 校验（防 DNS rebinding / 跨站请求）
function hostName(hostHeader) {
  let h = String(hostHeader || '').trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('[')) {
    const i = h.indexOf(']');
    return i > 0 ? h.slice(1, i) : h;
  }
  return h.split(':')[0];
}
function isLoopbackHostName(h) {
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}
function authMode(config) {
  const s = (config && config.server) || {};
  const host = String(s.host || '127.0.0.1').toLowerCase();
  return !!s.lanEnabled || !['127.0.0.1', 'localhost', '::1'].includes(host);
}
function hostAllowed(req, config) {
  const h = hostName(req.headers && req.headers.host);
  if (!h) return false;
  if (isLoopbackHostName(h)) return true;
  if (authMode(config)) return true; // 局域网/认证模式下按 Token 保护，允许 IP/主机名访问
  const cfgHost = String((config && config.server && config.server.host) || '').toLowerCase();
  if (cfgHost && !['0.0.0.0', '::', '[::]'].includes(cfgHost) && h === cfgHost) return true;
  return false;
}
function originAllowed(origin, req, config) {
  if (!origin) return true; // 非浏览器客户端（curl/脚本）；浏览器跨站请求必带 Origin
  let u;
  try { u = new URL(origin); } catch (e) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const oh = u.hostname.toLowerCase();
  if (isLoopbackHostName(oh)) return true;
  const rh = hostName(req.headers && req.headers.host);
  if (rh && oh === rh) return true;
  const cfgHost = String((config && config.server && config.server.host) || '').toLowerCase();
  if (cfgHost && !['0.0.0.0', '::', '[::]'].includes(cfgHost) && oh === cfgHost) return true;
  return false;
}
module.exports = { hostName, isLoopbackHostName, hostAllowed, originAllowed, authMode };
