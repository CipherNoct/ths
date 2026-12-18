// REST API 客户端（统一错误处理 + Token 支持）
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = 'ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const TOKEN_KEY = 'ths_wb_token';

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}
export function setToken(t: string) {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

function qs(params?: Record<string, any>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function request<T = any>(method: string, path: string, opts: { body?: any; params?: Record<string, any>; raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs(opts.params)}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    throw new ApiError('无法连接工作台服务，请确认服务已启动', 0, 'NETWORK');
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent('ths-auth-required'));
    throw new ApiError((json && json.error && json.error.message) || '需要访问 Token', 401, 'UNAUTHORIZED');
  }
  if (!res.ok || (json && json.ok === false)) {
    const err = json && json.error;
    throw new ApiError((err && err.message) || `请求失败 (${res.status})`, res.status, (err && err.code) || 'ERROR');
  }
  if (opts.raw) return json as T;
  return json ? json.data : null;
}

export const api = {
  get: <T = any>(path: string, params?: Record<string, any>) => request<T>('GET', path, { params }),
  post: <T = any>(path: string, body?: any) => request<T>('POST', path, { body: body === undefined ? {} : body }),
  patch: <T = any>(path: string, body?: any) => request<T>('PATCH', path, { body: body || {} }),
  del: <T = any>(path: string, params?: Record<string, any>) => request<T>('DELETE', path, { params }),
  raw: <T = any>(method: string, path: string, opts?: any) => request<T>(method, path, { ...(opts || {}), raw: true }),
};

export async function downloadReport(filename: string) {
  const token = getToken();
  const res = await fetch(`/api/reports/download?file=${encodeURIComponent(filename)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new ApiError('报告下载失败', res.status);
  return res.blob();
}
