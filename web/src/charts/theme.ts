// 图表主题 Token（从 CSS 变量读取，与 UI 保持单一来源）
export interface ChartTokens {
  surface: string; raised: string; overlay: string; inset: string;
  borderSubtle: string; borderDefault: string; borderStrong: string;
  textPrimary: string; textSecondary: string; textTertiary: string;
  accent: string; accentMuted: string;
  up: string; down: string; upBg: string; downBg: string; flat: string;
  critical: string; warn: string; info: string; observe: string;
  ma5: string; ma10: string; ma20: string; ma60: string;
  support: string; resistance: string; stop: string;
  isDark: boolean;
}

let cached: { key: string; tokens: ChartTokens } | null = null;

export function getChartTokens(): ChartTokens {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  const theme = root.getAttribute('data-theme') || 'dark';
  const color = root.getAttribute('data-color') || 'cn';
  const key = `${theme}|${color}`;
  if (cached && cached.key === key) return cached.tokens;
  const tokens: ChartTokens = {
    surface: v('--bg-surface') || '#101318',
    raised: v('--bg-surface-raised') || '#161a21',
    overlay: v('--bg-surface-overlay') || '#1b212a',
    inset: v('--bg-inset') || '#0c0f13',
    borderSubtle: v('--border-subtle') || '#1c222b',
    borderDefault: v('--border-default') || '#28313d',
    borderStrong: v('--border-strong') || '#3a4654',
    textPrimary: v('--text-primary') || '#e9eef4',
    textSecondary: v('--text-secondary') || '#9aa7b6',
    textTertiary: v('--text-tertiary') || '#667585',
    accent: v('--accent') || '#5b8dff',
    accentMuted: v('--accent-muted') || 'rgba(91,141,255,0.14)',
    up: v('--market-up') || '#f05a62',
    down: v('--market-down') || '#2ebd85',
    upBg: v('--market-up-bg') || 'rgba(240,90,98,0.12)',
    downBg: v('--market-down-bg') || 'rgba(46,189,133,0.12)',
    flat: v('--market-flat') || '#8c98a6',
    critical: v('--risk-critical') || '#ff5c5c',
    warn: v('--risk-warn') || '#f5a524',
    info: v('--risk-info') || '#6fb6ff',
    observe: v('--observe') || '#8fa8c8',
    ma5: v('--ma5') || '#e8c547',
    ma10: v('--ma10') || '#5b8dff',
    ma20: v('--ma20') || '#c084fc',
    ma60: v('--ma60') || '#fb7185',
    support: v('--level-support') || '#34d399',
    resistance: v('--level-resistance') || '#fbbf24',
    stop: v('--level-stop') || '#ff5c5c',
    isDark: theme !== 'light',
  };
  cached = { key, tokens };
  return tokens;
}

export function invalidateChartTokens() { cached = null; }

export function baseTooltip(t: ChartTokens) {
  return {
    backgroundColor: t.overlay,
    borderColor: t.borderDefault,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: t.textPrimary, fontSize: 12, fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-ui') || 'sans-serif' },
    extraCssText: `box-shadow:0 8px 24px rgba(0,0,0,${t.isDark ? 0.35 : 0.12});border-radius:6px;`,
    confine: true,
  };
}

export function baseAxis(t: ChartTokens, opts: { mono?: boolean } = {}) {
  return {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: t.textTertiary, fontSize: 11,
      fontFamily: opts.mono ? 'var(--font-mono), monospace' : undefined,
    },
    splitLine: { lineStyle: { color: t.borderSubtle, width: 1 } },
  };
}
