// 北京时间（UTC+8，与浏览器本地时区无关）
export function toBeijingClock(nowMs: number = Date.now()) {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  const wd = d.getUTCDay();
  return {
    dateStr: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    hour: d.getUTCHours(),
    min: d.getUTCMinutes(),
    sec: d.getUTCSeconds(),
    wd,
  };
}
export function marketPhaseOf(nowMs: number = Date.now()): { phase: string; inSession: boolean; label: string } {
  const c = toBeijingClock(nowMs);
  const m = c.hour * 60 + c.min;
  let phase = 'post';
  if (c.wd === 0 || c.wd === 6) phase = 'weekend';
  else if (m < 9 * 60 + 15) phase = 'pre';
  else if (m < 9 * 60 + 30) phase = 'auction';
  else if (m < 11 * 60 + 30) phase = 'am';
  else if (m < 13 * 60) phase = 'lunch';
  else if (m < 15 * 60) phase = 'pm';
  const labels: Record<string, string> = {
    pre: '盘前', auction: '集合竞价', am: '上午盘中', lunch: '午间休市', pm: '下午盘中', post: '已收盘', weekend: '周末休市',
  };
  return { phase, inSession: phase === 'am' || phase === 'pm', label: labels[phase] || phase };
}
