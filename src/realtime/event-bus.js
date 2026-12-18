// src/realtime/event-bus.js — 进程内事件总线（→ WebSocket 广播）
class EventBus {
  constructor() {
    this.listeners = new Map();
  }
  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(cb);
    return () => this.off(event, cb);
  }
  off(event, cb) {
    const set = this.listeners.get(event);
    if (set) set.delete(cb);
  }
  emit(event, data) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      try { cb(data); } catch (e) { /* 监听器异常不影响发布者 */ }
    }
  }
  clear() { this.listeners.clear(); }
}

module.exports = { EventBus };
