import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/monitor' },
  { path: '/monitor', name: 'monitor', component: () => import('./views/MonitorView.vue'), meta: { title: '实时监控' } },
  { path: '/stock/:code', name: 'stock', component: () => import('./views/StockDetailView.vue'), meta: { title: '个股详情' } },
  { path: '/alerts', name: 'alerts', component: () => import('./views/AlertsView.vue'), meta: { title: '告警与复盘' } },
  { path: '/market', name: 'market', component: () => import('./views/MarketView.vue'), meta: { title: '市场情绪' } },
  { path: '/portfolio', name: 'portfolio', component: () => import('./views/PortfolioView.vue'), meta: { title: '持仓风控' } },
  { path: '/scanner', name: 'scanner', component: () => import('./views/ScannerView.vue'), meta: { title: '选股扫描' } },
  { path: '/backtest', name: 'backtest', component: () => import('./views/BacktestView.vue'), meta: { title: '策略回测' } },
  { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue'), meta: { title: '设置与系统' } },
  { path: '/:pathMatch(.*)*', redirect: '/monitor' },
];
const router = createRouter({ history: createWebHistory(), routes });
router.afterEach(to => {
  document.title = `${to.meta.title || '工作台'} · thsWorkbench`;
});
export default router;
