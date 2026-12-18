// src/config.js — 配置加载（config.json 缺失时从 config.example.json 生成，自动补 bridge token）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

function deepMerge(base, over) {
  if (over === undefined || over === null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base) || typeof over !== 'object' || over === null || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

/** 读取油猴脚本内置的 bridge token（作为本机 Bridge 联调的默认 Token 来源） */
function readUserscriptToken(root) {
  try {
    const file = path.join(root, 'scripts', 'tonghuashun.user.js');
    const src = fs.readFileSync(file, 'utf8');
    const m = src.match(/token:\s*'([^']+)'/);
    return m ? m[1] : null;
  } catch (e) { return null; }
}

function writeConfigFile(configPath, config) {
  const out = { ...config };
  delete out.__root;
  delete out.__path;
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const tmp = `${configPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(out, null, 2) + '\n', 'utf8');
      try { fs.fsyncSync(fd); } catch (e) { /* ignore */ }
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, configPath);
    try { fs.chmodSync(configPath, 0o600); } catch (e) { /* ignore */ }
    return true;
  } catch (e) { return false; }
}

function loadConfig(opts = {}) {
  const configPath = opts.path || process.env.THS_WORKBENCH_CONFIG || path.join(ROOT, 'config.json');
  const examplePath = path.join(ROOT, 'config.example.json');
  let example = {};
  try { example = JSON.parse(fs.readFileSync(examplePath, 'utf8')); } catch (e) { /* ignore */ }
  let raw = {};
  let existed = fs.existsSync(configPath);
  if (existed) {
    try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
    catch (e) { throw new Error(`配置文件解析失败 ${configPath}: ${e.message}`); }
  }
  const config = deepMerge(example, raw);
  config.__root = ROOT;
  config.__path = configPath;
  if (!config.bridge) config.bridge = {};

  // bridge token：优先与 scripts/tonghuashun.user.js 内置 token 对齐（避免油猴 401），
  // 脚本缺失/无 token 时再随机生成。两进程（workbench / bridge-server）共享 config.json。
  const usToken = readUserscriptToken(ROOT);
  let dirty = false;
  if (!config.bridge.token) {
    if (usToken) {
      config.bridge.token = usToken;
      dirty = true;
    } else {
      config.bridge.token = crypto.randomBytes(24).toString('hex');
      dirty = true;
      if (!process.env.THS_LOG_SILENT) console.error('[config] 已自动生成 bridge token 并写入 config.json');
    }
  } else if (usToken && config.bridge.token !== usToken) {
    // 不再静默覆盖用户自定义 token；提示用 doctor --fix 对齐
    if (!process.env.THS_LOG_SILENT) {
      console.error('[config] 警告: config.json 的 bridge.token 与 scripts/tonghuashun.user.js 不一致（油猴会 401）；可运行 scripts/doctor.sh --fix 对齐');
    }
  }
  if (!opts.noWrite && (dirty || (!existed && !opts.noWrite))) {
    const ok = writeConfigFile(configPath, config);
    if (dirty && !ok && !process.env.THS_LOG_SILENT) console.error('[config] 写入 config.json 失败（目录只读？），本次仅内存生效');
  }
  return config;
}

/** 解析相对项目根目录的路径 */
function resolvePath(config, p) {
  if (!p) return null;
  return path.isAbsolute(p) ? p : path.join(config.__root || ROOT, p);
}

module.exports = { loadConfig, deepMerge, resolvePath, ROOT, writeConfigFile };
