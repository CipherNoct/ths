// WebSocket 客户端：自动重连 + 心跳 + 订阅分发（严格实例守卫，避免旧连接回调污染新状态）
export interface WsMessage { type: string; [k: string]: any }
type Listener = (msg: WsMessage) => void;

export class WorkbenchSocket {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private anyListeners = new Set<Listener>();
  private reconnectAttempt = 0;
  private timer: number | null = null;
  private pingTimer: number | null = null;
  private closedByUser = false;
  private getToken: () => string;
  state: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  onStateChange: ((s: string) => void) | null = null;

  constructor(getToken: () => string) {
    this.getToken = getToken;
  }

  on(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    return () => this.listeners.get(type)?.delete(fn);
  }
  onAny(fn: Listener) {
    this.anyListeners.add(fn);
    return () => this.anyListeners.delete(fn);
  }
  private setState(s: typeof this.state) {
    this.state = s;
    this.onStateChange?.(s);
  }

  connect() {
    this.closedByUser = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.setState('connecting');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = this.getToken();
    const url = `${proto}//${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch (e) { this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempt = 0;
      this.setState('connected');
      this.send({ type: 'hello' });
      this.startPing();
    };
    ws.onmessage = ev => {
      if (this.ws !== ws) return;
      let msg: WsMessage;
      try { msg = JSON.parse(String(ev.data)); } catch (e) { return; }
      if (!msg || !msg.type) return;
      if (msg.type === 'pong') return;
      const set = this.listeners.get(msg.type);
      if (set) for (const fn of set) { try { fn(msg); } catch (e) { /* ignore */ } }
      for (const fn of this.anyListeners) { try { fn(msg); } catch (e) { /* ignore */ } }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return; // 旧连接事件忽略
      this.stopPing();
      this.ws = null;
      if (this.closedByUser) { this.setState('disconnected'); return; }
      this.setState('disconnected');
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      try { ws.close(); } catch (e) { /* ignore */ }
    };
  }

  private scheduleReconnect() {
    if (this.closedByUser || this.timer) return;
    const delays = [1000, 2000, 5000, 10000];
    const d = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
    this.reconnectAttempt++;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (!this.closedByUser) this.connect();
    }, d);
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) this.send({ type: 'ping' });
    }, 15000);
  }
  private stopPing() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  send(obj: any) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
    }
  }

  reconnectWithNewToken() {
    this.disconnect();
    this.closedByUser = false;
    this.connect();
  }

  disconnect() {
    this.closedByUser = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.stopPing();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null;
      try { ws.close(); } catch (e) { /* ignore */ }
    }
    this.setState('disconnected');
  }
}
