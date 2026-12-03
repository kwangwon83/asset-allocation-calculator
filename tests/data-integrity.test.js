const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine');

const now = Date.parse('2026-12-03T01:00:00Z');
const tickers = 'SPY IWM QQQ VGK EWJ EEM VNQ PDBC GLD TLT HYG LQD IEF IWD SHY IWN VWO BND TIP SCHD BIL AGG EFA REM'.split(' ');
const prices = (n, up = false) => ({
    meta: { dateRange: { to: '2026-12-02' } },
    ...Object.fromEntries(tickers.map(t => [t, Array.from({length: n}, (_, i) => up ? 100 + i : 500 - i)]))
});
const economic = () => ({
    lastUpdated: '2026-12-03',
    unemployment: Array.from({ length: 13 }, (_, i) => ({
        date: new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 10), value: 4
    })),
    sp500_dividend_yield: { value: 1.1, date: '2026-12-02' },
    t10y3m_spread: { value: 1, date: '2026-12-02' }
});
test('241 closes cannot become PAA IEF or 252-session return', () => {
    const engine = new Engine(prices(241), economic());
    assert.equal(engine.getReturn('SPY', 252), null);
    assert.equal(engine.getWeightedMomentumScore('SPY'), null);
    for (const sid of ['PAA','DGA','RAA','DUAL','CDM','VAA','DAA'])
        assert.deepEqual(engine.calculateResult(sid, now).rows, [], sid);
});
test('252 closes suffice for SMA, but 253 are needed for 252-session return', () => {
    let engine = new Engine(prices(252), economic());
    assert.equal(engine.calculateResult('PAA', now).rows.find(r => r.ticker === 'IEF').allocation, 1);
    assert.equal(engine.getReturn('SPY', 252), null);
    engine = new Engine(prices(253, true), economic());
    assert.equal(engine.getReturn('SPY', 252), 2.52);
    assert.equal(engine.calculateResult('PAA', now).rows.find(r => r.ticker === 'IEF').allocation, 0);
    assert.equal(engine.calculateResult('DGA', now).issue, null);
});
test('fresh file timestamp cannot hide stale inputs or affect unrelated strategies', () => {
    const e = economic();
    e.sp500_dividend_yield.date = 'September 14, 2026';
    const engine = new Engine(prices(253), e);
    assert.match(engine.calculateResult('DGA', now).issue, /배당수익률/);
    assert.equal(engine.calculateResult('LAA', now).issue, null);
    assert.equal(engine.calculateResult('RAA', now).issue, null);
    assert.match(engine.getDataDateLabel(), /September 14, 2026/);
    e.unemployment[10].date = '2026-07-01';
    for (const sid of ['LAA','RAA']) assert.match(engine.calculateResult(sid, now).issue, /실업률/);
});
test('PAA blocks incomplete universe and stale prices', () => {
    const raw = prices(253);
    delete raw.EEM;
    assert.match(new Engine(raw, {}).calculateResult('PAA', now).issue, /가격 이력/);
    raw.meta.dateRange.to = '2026-11-15';
    assert.match(new Engine(raw, {}).calculateResult('PAA', now).issue, /가격 기준일/);
});
