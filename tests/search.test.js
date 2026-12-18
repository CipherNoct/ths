// tests/search.test.js — 搜索兜底解析（东方财富候选词 / 腾讯 smartbox）
import { describe, it, expect } from 'vitest';
import { parseEastmoneySuggest, parseTencentSmartbox, searchLocal } from '../src/services/search-service';
import { createStore } from '../src/store';

describe('parseEastmoneySuggest', () => {
  it('提取 A 股并过滤非股票/重复', () => {
    const json = {
      QuotationCodeTable: {
        Data: [
          { Code: '600519', Name: '贵州茅台', PinYin: 'GZMT', Classify: 'AStock', SecurityTypeName: '沪A' },
          { Code: '000001', Name: '平安银行', PinYin: 'PAYH', Classify: 'AStock', SecurityTypeName: '深A' },
          { Code: '600519', Name: '贵州茅台', PinYin: 'GZMT', Classify: 'AStock', SecurityTypeName: '沪A' },
          { Code: '510300', Name: '沪深300ETF', PinYin: 'HS300ETF', Classify: 'Fund', SecurityTypeName: '基金' },
          { Code: '588170', Name: '科创半导体ETF华夏', PinYin: 'KCBDTETFHX', Classify: 'Fund', SecurityTypeName: '基金' },
          { Code: '00700', Name: '腾讯控股', PinYin: 'TXKG', Classify: 'HKStock', SecurityTypeName: '港股' },
          { Code: '830799', Name: '北交所样本', PinYin: 'BJS', Classify: 'AStock', SecurityTypeName: '北A' },
        ],
      },
    };
    const rows = parseEastmoneySuggest(json);
    expect(rows.map(r => r.code)).toEqual(['600519', '000001', '510300', '588170']);
    expect(rows[0]).toMatchObject({ code: '600519', name: '贵州茅台', spell: 'gzmt', market: '沪A' });
    expect(rows[2]).toMatchObject({ code: '510300', market: '沪基金' });
  });
  it('异常输入安全返回空数组', () => {
    expect(parseEastmoneySuggest(null)).toEqual([]);
    expect(parseEastmoneySuggest({})).toEqual([]);
  });
});

describe('parseTencentSmartbox', () => {
  it('解析 unicode 转义结果并仅保留沪深 A 股', () => {
    const text = 'v_hint="sh~600519~贵州茅台~gzmt~GP-A^sz~000001~平安银行~payh~GP-A^sh~588170~科创半导体ETF华夏~kcbdtetfhx~ETF^hk~00700~腾讯控股~txkg~GP-HK"';
    const rows = parseTencentSmartbox(text);
    expect(rows.map(r => r.code)).toEqual(['600519', '000001', '588170']);
    expect(rows[0]).toMatchObject({ name: '贵州茅台', spell: 'gzmt', market: '沪A' });
    expect(rows[2]).toMatchObject({ name: '科创半导体ETF华夏', market: '沪基金' });
  });
  it('无结果返回空数组', () => {
    expect(parseTencentSmartbox('v_hint=""')).toEqual([]);
    expect(parseTencentSmartbox('')).toEqual([]);
  });
});

describe('searchLocal', () => {
  it('本地名称/代码匹配兜底', () => {
    const store = createStore({ file: ':memory:' });
    store.watchlist.add({ code: '600519', name: '贵州茅台', market: '17' });
    store.watchlist.setName('000001', '平安银行');
    const ctx = { store };
    expect(searchLocal(ctx, '茅台').map(r => r.code)).toEqual(['600519']);
    expect(searchLocal(ctx, '000001').map(r => r.code)).toEqual(['000001']);
    expect(searchLocal(ctx, '不存在')).toEqual([]);
    store.close();
  });
});
