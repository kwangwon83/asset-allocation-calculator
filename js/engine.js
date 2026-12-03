/**
 * Asset Allocation Calculator Engine
 * Returns every strategy candidate row and applies allocation only to selected assets.
 */

class AllocationEngine {
    constructor(prices, economic) {
        this.prices = prices;
        this.economic = economic || {};
    }

    getCurrentPrice(ticker) {
        if (ticker === 'USD') return 1;
        const arr = this.prices[ticker];
        const price = arr?.[arr.length - 1];
        return Number.isFinite(price) && price > 0 ? price : null;
    }

    getPriceNDaysAgo(ticker, n) {
        const arr = this.prices[ticker];
        if (!arr || arr.length <= n) return null;
        const price = arr[arr.length - 1 - n];
        return Number.isFinite(price) && price > 0 ? price : null;
    }

    getReturn(ticker, days) {
        const current = this.getCurrentPrice(ticker);
        const past = this.getPriceNDaysAgo(ticker, days);
        if (!current || !past || past === 0) return null;
        return (current - past) / past;
    }

    getMomentumScore(ticker, periods = [21, 63, 126, 252]) {
        const values = periods.map(days => this.getReturn(ticker, days));
        return values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) / values.length : null;
    }

    getWeightedMomentumScore(ticker) {
        const parts = [
            { days: 21, weight: 12 },
            { days: 63, weight: 4 },
            { days: 126, weight: 2 },
            { days: 252, weight: 1 }
        ];
        let score = 0;
        for (const part of parts) {
            const ret = this.getReturn(ticker, part.days);
            if (ret === null) return null;
            score += ret * part.weight;
        }
        return score;
    }

    getSMA(ticker, period) {
        const arr = this.prices[ticker];
        if (!arr || arr.length < period) return null;
        const slice = arr.slice(arr.length - period);
        return slice.every(price => Number.isFinite(price) && price > 0)
            ? slice.reduce((a, b) => a + b, 0) / period : null;
    }

    getSmaMomentum(ticker, period) {
        const current = this.getCurrentPrice(ticker);
        const sma = this.getSMA(ticker, period);
        return current && sma ? (current / sma) - 1 : null;
    }

    getDailyReturns(ticker, days) {
        const arr = this.prices[ticker];
        if (!arr || arr.length < days + 1) return [];
        const slice = arr.slice(arr.length - days - 1);
        const result = [];
        for (let i = 1; i < slice.length; i++) {
            if (slice[i - 1]) result.push((slice[i] - slice[i - 1]) / slice[i - 1]);
        }
        return result;
    }

    getVolatility(ticker, days = 84) {
        const returns = this.getDailyReturns(ticker, days);
        if (returns.length < 2) return null;
        const avg = returns.reduce((a, b) => a + b, 0) / returns.length;
        const variance = returns.reduce((s, r) => s + Math.pow(r - avg, 2), 0) / (returns.length - 1);
        return Math.sqrt(variance);
    }

    getCorrelation(a, b, days = 84) {
        const ar = this.getDailyReturns(a, days);
        const br = this.getDailyReturns(b, days);
        const n = Math.min(ar.length, br.length);
        if (n < 2) return null;
        const ax = ar.slice(ar.length - n);
        const bx = br.slice(br.length - n);
        const am = ax.reduce((s, r) => s + r, 0) / n;
        const bm = bx.reduce((s, r) => s + r, 0) / n;
        let cov = 0;
        let av = 0;
        let bv = 0;
        for (let i = 0; i < n; i++) {
            const ad = ax[i] - am;
            const bd = bx[i] - bm;
            cov += ad * bd;
            av += ad * ad;
            bv += bd * bd;
        }
        return av && bv ? cov / Math.sqrt(av * bv) : null;
    }

    getAverageCorrelation(ticker, universe, days = 84) {
        const values = universe
            .filter(t => t !== ticker)
            .map(t => this.getCorrelation(ticker, t, days))
            .filter(v => v !== null);
        return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    }

    getUnemploymentCurrentAndPast() {
        const u = this.economic.unemployment;
        if (!u || u.length < 13) return null;
        return { current: u[u.length - 1].value, past12m: u[u.length - 13].value };
    }

    isSP500Uptrend() {
        const signal = this.getSmaMomentum('SPY', 200);
        return signal !== null && signal > 0;
    }

    isUnemploymentAboveAverage() {
        const u = this.economic.unemployment;
        if (!u || u.length < 13) return false;
        const current = u[u.length - 1].value;
        const avg12m = u.slice(u.length - 13, u.length - 1).reduce((s, x) => s + x.value, 0) / 12;
        return current > avg12m;
    }

    scoreTickers(tickers, scoreFn) {
        return tickers.map(ticker => ({
            ticker,
            score: scoreFn.call(this, ticker),
            price: this.getCurrentPrice(ticker)
        })).filter(x => x.score !== null && x.price !== null);
    }

    sortByScoreDesc(rows) {
        return rows.slice().sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return a.ticker.localeCompare(b.ticker);
        });
    }

    makeRow(ticker, allocation, category = null, sector = null, score = null) {
        return {
            category: category || this.getCategory(ticker),
            sector: sector || this.getSector(ticker),
            ticker,
            price: this.getCurrentPrice(ticker),
            score,
            allocation,
            remark: this.getRemark(ticker)
        };
    }

    rowsForUniverse(tickers, allocations = {}, scoreFn = null, categoryFn = null) {
        const seen = new Set();
        return tickers.filter(ticker => {
            if (seen.has(ticker)) return false;
            seen.add(ticker);
            return true;
        }).map(ticker => this.makeRow(
            ticker,
            allocations[ticker] || 0,
            categoryFn ? categoryFn(ticker) : this.getCategory(ticker),
            this.getSector(ticker),
            scoreFn ? scoreFn.call(this, ticker) : null
        ));
    }

    // ====== STRATEGIES ======

    calcPERM() {
        return this.rowsForUniverse(
            ['SPY', 'TLT', 'GLD', 'BIL'],
            { SPY: 0.25, TLT: 0.25, GLD: 0.25, BIL: 0.25 }
        );
    }

    getKoreaEtfRows(profile) {
        const profiles = {
            STABLE: {
                '363580.KS': 0.205,
                '360750.KS': 0.125,
                '411060.KS': 0.05,
                '365780.KS': 0.20,
                '284430.KS': 0.12,
                '272580.KS': 0.30
            },
            NEUTRAL: {
                '363580.KS': 0.245,
                '360750.KS': 0.175,
                '411060.KS': 0.15,
                '365780.KS': 0.175,
                '284430.KS': 0.105,
                '272580.KS': 0.15
            },
            GROWTH: {
                '363580.KS': 0.29,
                '360750.KS': 0.25,
                '411060.KS': 0.20,
                '365780.KS': 0.10,
                '284430.KS': 0.06,
                '272580.KS': 0.10
            }
        };
        const rows = [
            { ticker: '363580.KS', category: '위험자산', sector: '한국 주식', displayName: 'KIWOOM 200TR' },
            { ticker: '360750.KS', category: '위험자산', sector: '미국 주식(UH)', displayName: 'TIGER 미국S&P 500' },
            { ticker: '411060.KS', category: '위험자산', sector: '금(UH)', displayName: 'ACE KRX금현물' },
            { ticker: '365780.KS', category: '안전자산', sector: '한국 국채', displayName: 'ACE 국고채10년' },
            { ticker: '284430.KS', category: '안전자산', sector: '미국 국채(UH)', displayName: 'KODEX 200미국채혼합' },
            { ticker: '272580.KS', category: '안전자산', sector: '현금성 자산', displayName: 'TIGER 단기채권액티브' }
        ];
        const allocations = profiles[profile] || profiles.NEUTRAL;
        return rows.map(row => ({
            ...this.makeRow(row.ticker, allocations[row.ticker] || 0, row.category, row.sector, null),
            displayName: row.displayName
        }));
    }

    calcKORETF_STABLE() {
        return this.getKoreaEtfRows('STABLE');
    }

    calcKORETF_NEUTRAL() {
        return this.getKoreaEtfRows('NEUTRAL');
    }

    calcKORETF_GROWTH() {
        return this.getKoreaEtfRows('GROWTH');
    }

    calcKORETF() {
        return this.calcKORETF_NEUTRAL();
    }

    calcLAA() {
        const flexible = (this.isSP500Uptrend() || this.isUnemploymentAboveAverage()) ? 'QQQ' : 'SHY';
        return this.rowsForUniverse(
            ['IWD', 'QQQ', 'IEF', 'GLD', 'SHY'],
            { IWD: 0.25, IEF: 0.25, GLD: 0.25, [flexible]: 0.25 },
            ticker => ['QQQ', 'SHY'].includes(ticker) ? null : this.getMomentumScore(ticker)
        );
    }

    calcRAA() {
        const universe = ['QQQ', 'IWN', 'IEF', 'TLT', 'GLD', 'VWO', 'BND'];
        const fixed = { QQQ: 0.20, IWN: 0.20, IEF: 0.20, TLT: 0.20, GLD: 0.20 };
        const unemployment = this.getUnemploymentCurrentAndPast();
        const expansion = unemployment ? unemployment.current < unemployment.past12m : false;
        const canary = this.scoreTickers(['VWO', 'BND'], this.getWeightedMomentumScore);
        const canaryPositive = canary.length === 2 && canary.every(x => x.score > 0);
        const allocations = (expansion || canaryPositive) ? fixed : { IEF: 0.50, TLT: 0.50 };
        return this.rowsForUniverse(universe, allocations, this.getWeightedMomentumScore);
    }

    calcGTAA() {
        const assets = ['SPY', 'EFA', 'IEF', 'PDBC', 'VNQ'];
        const allocations = {};
        let cash = 0;
        for (const ticker of assets) {
            const score = this.getSmaMomentum(ticker, 210);
            if (score !== null && score > 0) allocations[ticker] = 0.20;
            else cash += 0.20;
        }
        allocations.USD = cash;
        return this.rowsForUniverse([...assets, 'USD'], allocations, ticker => ticker === 'USD' ? null : this.getSmaMomentum(ticker, 210));
    }

    calcPAA() {
        const assets = ['SPY', 'IWM', 'QQQ', 'VGK', 'EWJ', 'EEM', 'VNQ', 'PDBC', 'GLD', 'TLT', 'HYG', 'LQD'];
        const scored = this.sortByScoreDesc(this.scoreTickers(assets, ticker => this.getSmaMomentum(ticker, 252)));
        const positive = scored.filter(x => x.score > 0);
        const allocations = {};
        if (positive.length <= 6) {
            allocations.IEF = 1.0;
        } else {
            const selected = positive.slice(0, positive.length - 6);
            selected.forEach(x => { allocations[x.ticker] = 1 / 6; });
            allocations.IEF = 1 - (selected.length / 6);
        }
        return this.rowsForUniverse([...assets, 'IEF'], allocations, ticker => ticker === 'IEF' ? null : this.getSmaMomentum(ticker, 252));
    }

    calcDAA() {
        const offensive = ['SPY', 'IWM', 'QQQ', 'VGK', 'EWJ', 'EEM', 'VNQ', 'PDBC', 'GLD', 'TLT', 'HYG', 'LQD'];
        const defensive = ['SHY', 'IEF', 'LQD'];
        const canary = ['VWO', 'BND'];
        const canaryScored = this.scoreTickers(canary, this.getWeightedMomentumScore);
        const canaryPositive = canaryScored.length === canary.length && canaryScored.every(x => x.score >= 0);
        const allocations = {};
        if (canaryPositive) {
            this.sortByScoreDesc(this.scoreTickers(offensive, this.getWeightedMomentumScore)).slice(0, 2)
                .forEach(x => { allocations[x.ticker] = 0.50; });
        } else {
            const selected = this.sortByScoreDesc(this.scoreTickers(defensive, this.getWeightedMomentumScore))[0];
            if (selected) allocations[selected.ticker] = 1.0;
            else allocations.USD = 1.0;
        }
        const universe = [...offensive, ...defensive, ...canary];
        if (allocations.USD) universe.push('USD');
        return this.rowsForUniverse(universe, allocations, ticker => ticker === 'USD' ? null : this.getWeightedMomentumScore(ticker));
    }

    calcVAA() {
        const offensive = ['SPY', 'EFA', 'EEM', 'AGG'];
        const defensive = ['LQD', 'SHY', 'IEF'];
        const offensiveScored = this.scoreTickers(offensive, this.getWeightedMomentumScore);
        const allOffensivePositive = offensiveScored.length === offensive.length && offensiveScored.every(x => x.score >= 0);
        const selectedUniverse = allOffensivePositive ? offensive : defensive;
        const selected = this.sortByScoreDesc(this.scoreTickers(selectedUniverse, this.getWeightedMomentumScore))[0];
        const allocations = selected ? { [selected.ticker]: 1.0 } : { USD: 1.0 };
        const universe = [...offensive, ...defensive];
        if (allocations.USD) universe.push('USD');
        return this.rowsForUniverse(universe, allocations, ticker => ticker === 'USD' ? null : this.getWeightedMomentumScore(ticker));
    }

    calcFAA() {
        const assets = ['VTI', 'VEA', 'VWO', 'SHY', 'BND', 'PDBC', 'VNQ'];
        const scored = assets.map(ticker => ({
            ticker,
            momentum: this.getReturn(ticker, 84),
            volatility: this.getVolatility(ticker, 84),
            correlation: this.getAverageCorrelation(ticker, assets, 84),
            price: this.getCurrentPrice(ticker)
        })).filter(x => x.momentum !== null && x.volatility !== null && x.correlation !== null && x.price !== null);
        const ranked = this.addCompositeRanks(scored, [
            { key: 'momentum', descending: true, weight: 1 },
            { key: 'volatility', descending: false, weight: 0.5 },
            { key: 'correlation', descending: false, weight: 0.5 }
        ]);
        const allocations = {};
        ranked.sort((a, b) => a.composite - b.composite).slice(0, 3).forEach(x => {
            if (x.momentum > 0) allocations[x.ticker] = 1 / 3;
            else allocations.USD = (allocations.USD || 0) + (1 / 3);
        });
        return this.rowsForUniverse([...assets, 'USD'], allocations, ticker => ticker === 'USD' ? null : this.getReturn(ticker, 84));
    }

    calcAAA() {
        const assets = ['SPY', 'VGK', 'EWJ', 'EEM', 'VNQ', 'RWX', 'IEF', 'TLT', 'GLD', 'PDBC'];
        const candidates = this.scoreTickers(assets, ticker => this.getReturn(ticker, 126)).filter(x => x.score >= 0);
        const allocations = {};
        if (candidates.length) {
            const selected = candidates.map(x => x.ticker);
            const weights = this.minimumVarianceWeights(selected, 126);
            selected.forEach((ticker, idx) => { allocations[ticker] = weights[idx]; });
        } else {
            allocations.USD = 1.0;
        }
        const universe = allocations.USD ? [...assets, 'USD'] : assets;
        return this.rowsForUniverse(universe, allocations, ticker => ticker === 'USD' ? null : this.getReturn(ticker, 126));
    }

    calcDUAL() {
        const spyScore = this.getReturn('SPY', 252);
        const efaScore = this.getReturn('EFA', 252);
        const bilScore = this.getReturn('BIL', 252);
        const allocations = { SPY: 0, EFA: 0, AGG: 0 };
        if (spyScore !== null && bilScore !== null && spyScore > bilScore) {
            const selected = this.sortByScoreDesc([
                { ticker: 'SPY', score: spyScore },
                { ticker: 'EFA', score: efaScore }
            ].filter(x => x.score !== null))[0];
            if (selected) allocations[selected.ticker] = 1.0;
        } else {
            allocations.AGG = 1.0;
        }
        return this.rowsForUniverse(['SPY', 'EFA', 'AGG'], allocations, ticker => this.getReturn(ticker, 252));
    }

    calcCDM() {
        const groups = [['SPY', 'EFA'], ['LQD', 'HYG'], ['VNQ', 'REM'], ['TLT', 'GLD']];
        const bilScore = this.getReturn('BIL', 252);
        const allocations = {};
        let cash = 0;
        for (const group of groups) {
            const selected = this.sortByScoreDesc(this.scoreTickers(group, ticker => this.getReturn(ticker, 252)))[0];
            if (selected && bilScore !== null && selected.score > bilScore) allocations[selected.ticker] = 0.25;
            else cash += 0.25;
        }
        allocations.BIL = cash;
        return this.rowsForUniverse([...groups.flat(), 'BIL'], allocations, ticker => ticker === 'BIL' ? this.getReturn('BIL', 252) : this.getReturn(ticker, 252));
    }

    calcADM() {
        const stocks = ['SPY', 'SCZ'];
        const bonds = ['TLT', 'TIP'];
        const allocations = {};
        const bestStock = this.sortByScoreDesc(this.scoreTickers(stocks, ticker => this.getMomentumScore(ticker, [21, 63, 126])))[0];
        if (bestStock && bestStock.score > 0) {
            allocations[bestStock.ticker] = 1.0;
        } else {
            const bestBond = this.sortByScoreDesc(this.scoreTickers(bonds, ticker => this.getMomentumScore(ticker, [21, 63, 126])))[0];
            if (bestBond) allocations[bestBond.ticker] = 1.0;
            else allocations.USD = 1.0;
        }
        const universe = allocations.USD ? [...stocks, ...bonds, 'USD'] : [...stocks, ...bonds];
        return this.rowsForUniverse(universe, allocations, ticker => ticker === 'USD' ? null : this.getMomentumScore(ticker, [21, 63, 126]));
    }

    calcDYNBOND() {
        const bonds = ['SHY', 'IEF', 'TLT', 'TIP', 'LQD', 'HYG', 'BWX', 'EMB'];
        const selected = this.sortByScoreDesc(this.scoreTickers(bonds, ticker => this.getReturn(ticker, 126))).slice(0, 3);
        const allocations = {};
        selected.forEach(x => {
            if (x.score > 0) allocations[x.ticker] = 1 / 3;
            else allocations.USD = (allocations.USD || 0) + (1 / 3);
        });
        return this.rowsForUniverse([...bonds, 'USD'], allocations, ticker => ticker === 'USD' ? null : this.getReturn(ticker, 126));
    }

    calcDGA() {
        const offensive = ['QQQ', 'SCHD'];
        const defensive = ['BIL', 'TLT', 'PDBC'];
        const canaryScore = this.getSmaMomentum('TIP', 252);
        const dividendYield = this.economic?.sp500_dividend_yield?.value;
        const yieldSpread = this.economic?.t10y3m_spread?.value;
        const riskOff = (
            (canaryScore !== null && canaryScore < 0) ||
            (typeof dividendYield === 'number' && dividendYield < 1.6) ||
            (typeof yieldSpread === 'number' && yieldSpread < -0.5)
        );
        const allocations = {};

        if (riskOff) {
            const selected = this.sortByScoreDesc(this.scoreTickers(defensive, ticker => this.getSmaMomentum(ticker, 126)))[0];
            if (selected && selected.score > 0) allocations[selected.ticker] = 1.0;
            else allocations.USD = 1.0;
        } else {
            const selected = this.sortByScoreDesc(this.scoreTickers(offensive, ticker => this.getMomentumScore(ticker, [21, 63, 126, 189, 252])))[0];
            if (selected) allocations[selected.ticker] = 1.0;
            else allocations.USD = 1.0;
        }

        const universe = [...offensive, ...defensive, 'TIP'];
        if (allocations.USD) universe.push('USD');
        return this.rowsForUniverse(universe, allocations, ticker => {
            if (ticker === 'USD') return null;
            if (offensive.includes(ticker)) return this.getMomentumScore(ticker, [21, 63, 126, 189, 252]);
            if (defensive.includes(ticker)) return this.getSmaMomentum(ticker, 126);
            if (ticker === 'TIP') return this.getSmaMomentum(ticker, 252);
            return null;
        });
    }

    // ====== PORTFOLIO HELPERS ======

    addCompositeRanks(items, specs) {
        const output = items.map(x => ({ ...x, composite: 0 }));
        for (const spec of specs) {
            const ranked = output.slice().sort((a, b) => {
                const diff = spec.descending ? b[spec.key] - a[spec.key] : a[spec.key] - b[spec.key];
                return diff || a.ticker.localeCompare(b.ticker);
            });
            ranked.forEach((item, idx) => {
                const target = output.find(x => x.ticker === item.ticker);
                target.composite += (idx + 1) * spec.weight;
            });
        }
        return output;
    }

    minimumVarianceWeights(tickers, days = 126) {
        if (tickers.length === 1) return [1];
        const returns = tickers.map(t => this.getDailyReturns(t, days));
        const nDays = Math.min(...returns.map(r => r.length));
        if (nDays < 2) return tickers.map(() => 1 / tickers.length);
        const aligned = returns.map(r => r.slice(r.length - nDays));
        const covariance = this.covarianceMatrix(aligned);
        try {
            return this.calculateLongOnlyMVP(covariance);
        } catch (e) {
            console.error('[AllocationEngine] Long-only MVP failed:', e);
            return tickers.map(() => 1 / tickers.length);
        }
    }

    covarianceMatrix(returns) {
        const n = returns.length;
        const len = returns[0].length;
        const means = returns.map(row => row.reduce((a, b) => a + b, 0) / len);
        const matrix = Array.from({ length: n }, () => Array(n).fill(0));
        for (let i = 0; i < n; i++) {
            for (let j = i; j < n; j++) {
                let cov = 0;
                for (let k = 0; k < len; k++) cov += (returns[i][k] - means[i]) * (returns[j][k] - means[j]);
                cov /= (len - 1);
                matrix[i][j] = cov;
                matrix[j][i] = cov;
            }
        }
        return matrix;
    }

    invertMatrix(matrix) {
        const rows = matrix.length;
        let cols = matrix[0].length;
        const aug = [];

        for (let i = 0; i < rows; i++) {
            aug[i] = matrix[i].slice();
            for (let j = 0; j < rows; j++) {
                aug[i][cols + j] = (i === j) ? 1 : 0;
            }
        }

        cols *= 2;
        for (let k = 0; k < rows; k++) {
            let pivotRow = k;
            for (let i = k + 1; i < rows; i++) {
                if (Math.abs(aug[i][k]) > Math.abs(aug[pivotRow][k])) {
                    pivotRow = i;
                }
            }

            const tmp = aug[pivotRow];
            aug[pivotRow] = aug[k];
            aug[k] = tmp;

            const pivot = aug[k][k];
            if (pivot === 0) throw new Error('Matrix is singular');

            for (let j = k; j < cols; j++) aug[k][j] /= pivot;

            for (let i = 0; i < rows; i++) {
                if (i !== k) {
                    const factor = aug[i][k];
                    for (let j = k; j < cols; j++) {
                        aug[i][j] -= aug[k][j] * factor;
                    }
                }
            }
        }

        return aug.map(row => row.slice(rows));
    }

    matrixMultiply(a, b) {
        const rowsA = a.length;
        const colsA = a[0].length;
        const rowsB = b.length;
        const colsB = b[0].length;
        if (colsA !== rowsB) throw new Error('Matrix dimensions mismatch for multiplication');

        const out = [];
        for (let i = 0; i < rowsA; i++) {
            out[i] = [];
            for (let j = 0; j < colsB; j++) {
                out[i][j] = 0;
                for (let k = 0; k < colsA; k++) out[i][j] += a[i][k] * b[k][j];
            }
        }
        return out;
    }

    dot(a, b) {
        if (a.length !== b.length) throw new Error('Vector dimensions mismatch for dot product');
        return a.reduce((sum, value, idx) => sum + value * b[idx], 0);
    }

    computeSubsetMVP(covariance, active) {
        const subCov = active.map(i => active.map(j => covariance[i][j]));
        const invCov = this.invertMatrix(subCov);
        const ones = new Array(active.length).fill(1);
        const invCovOnes = this.matrixMultiply(invCov, ones.map(x => [x]));
        const invCovOnesFlat = invCovOnes.map(row => row[0]);
        const denom = this.dot(ones, invCovOnesFlat);
        if (denom === 0) throw new Error('Denominator is zero');
        return invCovOnesFlat.map(x => x / denom);
    }

    calculateLongOnlyMVP(covariance) {
        const active = covariance.map((_, idx) => idx);

        while (active.length > 0) {
            const weights = this.computeSubsetMVP(covariance, active);
            const minWeight = Math.min(...weights);

            if (minWeight >= 0) {
                const fullWeights = new Array(covariance.length).fill(0);
                active.forEach((assetIdx, idx) => { fullWeights[assetIdx] = weights[idx]; });
                return fullWeights;
            }

            active.splice(weights.indexOf(minWeight), 1);
        }

        return new Array(covariance.length).fill(1 / covariance.length);
    }

    getRemark(ticker) {
        const remarks = {
            SPY: 'SPY : SPDR S&P 500 ETF Trust',
            TLT: 'TLT : iShares 20+ Year Treasury Bond ETF',
            GLD: 'GLD : SPDR Gold Trust',
            BIL: 'BIL : SPDR Bloomberg 1-3 Month T-Bill ETF',
            IWD: 'IWD : iShares Russell 1000 Value ETF',
            QQQ: 'QQQ : Invesco QQQ Trust',
            IEF: 'IEF : iShares 7-10 Year Treasury Bond ETF',
            SHY: 'SHY : iShares 1-3 Year Treasury Bond ETF',
            IWM: 'IWM : iShares Russell 2000 ETF',
            IWN: 'IWN : iShares Russell 2000 Value ETF',
            VWO: 'VWO : Vanguard Emerging Markets Stock Index Fund',
            BND: 'BND : Vanguard Total Bond Market ETF',
            EFA: 'EFA : iShares MSCI EAFE ETF',
            PDBC: 'PDBC : Invesco Optimum Yield Diversified Commodity Strategy No K-1 ETF',
            VNQ: 'VNQ : Vanguard Real Estate Index Fund',
            VGK: 'VGK : Vanguard European Stock Index Fund',
            EWJ: 'EWJ : iShares MSCI Japan ETF',
            EEM: 'EEM : iShares MSCI Emerging Markets ETF',
            HYG: 'HYG : iShares iBoxx $ High Yield Corporate Bond ETF',
            LQD: 'LQD : iShares iBoxx $ Investment Grade Corporate Bond ETF',
            REM: 'REM : iShares Mortgage Real Estate Capped ETF',
            TIP: 'TIP : iShares TIPS Bond ETF',
            AGG: 'AGG : iShares Core U.S. Aggregate Bond ETF',
            SCZ: 'SCZ : iShares MSCI EAFE Small-Cap ETF',
            SCHD: 'SCHD : Schwab U.S. Dividend Equity ETF',
            BWX: 'BWX : SPDR Bloomberg International Treasury Bond ETF',
            EMB: 'EMB : iShares J.P. Morgan USD Emerging Markets Bond ETF',
            RWX: 'RWX : SPDR Dow Jones International Real Estate ETF',
            VTI: 'VTI : Vanguard Total Stock Market ETF',
            VEA: 'VEA : Vanguard FTSE Developed Markets ETF',
            '363580.KS': 'KIWOOM 200TR',
            '360750.KS': 'TIGER 미국S&P 500',
            '411060.KS': 'ACE KRX금현물',
            '365780.KS': 'ACE 국고채10년',
            '284430.KS': 'KODEX 200미국채혼합',
            '272580.KS': 'TIGER 단기채권액티브',
            USD: 'USD : US Dollar'
        };
        return remarks[ticker] || ticker;
    }

    getSector(ticker) {
        const sectors = {
            SPY: '미국 대형주', IWD: '미국 대형가치주', QQQ: '나스닥', IWM: '미국 소형주',
            IWN: '미국 소형가치주', SCZ: '전세계 소형주', VTI: '미국 주식',
            SCHD: '미국 고배당주',
            VGK: '유럽 주식', EWJ: '일본 주식', EEM: '신흥국 주식', VWO: '신흥국 주식',
            EFA: '선진국 주식', VEA: '선진국 주식', VNQ: '미국 리츠', REM: '모기지 리츠',
            RWX: '국제 리츠', IEF: '미국 중기채', TLT: '미국 장기채', SHY: '미국 단기국채',
            BND: '미국 종합채권', AGG: '미국 혼합채권', HYG: '미국 하이일드 채권',
            LQD: '미국 회사채', TIP: '미국 물가연동채', BWX: '국제 채권', EMB: '신흥국 채권',
            GLD: '금', PDBC: '원자재',
            BIL: '초단기채권',
            '363580.KS': '국내 주식', '360750.KS': '미국 주식', '411060.KS': '금',
            '365780.KS': '국고채', '284430.KS': '주식/채권 혼합', '272580.KS': '단기채권',
            USD: '현금'
        };
        return sectors[ticker] || '기타';
    }

    getCategory(ticker) {
        if (['SPY', 'IWD', 'QQQ', 'IWM', 'IWN', 'SCZ', 'VTI', 'VGK', 'EWJ', 'EEM', 'VWO', 'EFA', 'VEA', 'SCHD', '363580.KS', '360750.KS'].includes(ticker)) return '주식';
        if (['VNQ', 'REM', 'RWX'].includes(ticker)) return '리츠';
        if (['IEF', 'TLT', 'SHY', 'BND', 'AGG', 'HYG', 'LQD', 'TIP', 'BWX', 'EMB', 'BIL', '365780.KS', '272580.KS'].includes(ticker)) return '채권';
        if (['GLD', 'PDBC', '411060.KS'].includes(ticker)) return '원자재';
        if (ticker === '284430.KS') return '혼합';
        if (ticker === 'USD') return '현금';
        return '기타';
    }

    static DAY_MS = 86400000;
    // Calendar-day tolerances allow for weekends, holidays, and monthly releases.
    static MAX_AGE = { price: 10, unemployment: 70, dividend: 14, spread: 10 };

    getDataDateLabel() {
        const dates = this.prices?.meta?.dateRange;
        const e = this.economic;
        return [
            '가격 종가: ' + (dates?.to || '미확인'),
            '경제지표 파일 갱신: ' + (e.lastUpdated || '미확인'),
            '실업률: ' + (e.unemployment?.at(-1)?.date || '미확인'),
            '배당수익률: ' + (e.sp500_dividend_yield?.date || '미확인'),
            '금리차: ' + (e.t10y3m_spread?.date || '미확인')
        ].join(' · ');
    }

    isFresh(value, maxDays, now) {
        const day = Date.parse(value);
        const age = (now - day) / AllocationEngine.DAY_MS;
        return Number.isFinite(age) && age >= -1 && age <= maxDays;
    }

    getDataIssue(strategy, now = Date.now()) {
        const age = AllocationEngine.MAX_AGE;
        if (!this.isFresh(this.prices?.meta?.dateRange?.to, age.price, now))
            return '가격 기준일이 오래됐거나 확인되지 않습니다.';
        const sma = (tickers, count) => tickers.every(t => this.getSMA(t, count) !== null);
        const returns = (tickers, count) => tickers.every(t => this.getReturn(t, count) !== null);
        const complete = tickers => tickers.every(t => this.getCurrentPrice(t) !== null);
        const p = '필요한 종목의 가격 이력이 부족합니다.';
        const e = this.economic;
        if (['LAA', 'RAA'].includes(strategy)) {
            const u = e.unemployment?.slice(-13) ?? [];
            const consecutive = u.length === 13 && u.every((x, i) => {
                if (!Number.isFinite(x?.value) || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(x?.date)) return false;
                if (i === 0) return true;
                const prior = new Date(u[i - 1].date);
                prior.setUTCMonth(prior.getUTCMonth() + 1);
                return prior.toISOString().slice(0, 10) === x.date;
            });
            if (!consecutive || !this.isFresh(u.at(-1)?.date, age.unemployment, now))
                return '최신 실업률 또는 연속 13개월 자료가 없습니다.';
        }
        switch (strategy) {
        case 'PAA':
            if (!sma(['SPY','IWM','QQQ','VGK','EWJ','EEM','VNQ','PDBC','GLD','TLT','HYG','LQD'], 252) || !complete(['IEF'])) return p;
            break;
        case 'LAA':
            if (!sma(['SPY'], 200) || !complete(['IWD','QQQ','IEF','GLD','SHY'])) return p;
            break;
        case 'RAA':
            if (!returns(['VWO','BND'], 252) || !complete(['QQQ','IWN','IEF','TLT','GLD'])) return p;
            break;
        case 'DGA':
            if (!Number.isFinite(e.sp500_dividend_yield?.value) || !this.isFresh(e.sp500_dividend_yield?.date, age.dividend, now))
                return '최신 S&P 500 배당수익률이 없습니다.';
            if (!Number.isFinite(e.t10y3m_spread?.value) || !this.isFresh(e.t10y3m_spread?.date, age.spread, now))
                return '최신 10년-3개월 금리차가 없습니다.';
            if (!sma(['TIP'], 252) || !returns(['QQQ','SCHD'], 252) || !sma(['BIL','TLT','PDBC'], 126)) return p;
            break;
        case 'DUAL':
            if (!returns(['SPY','EFA','BIL'], 252) || !complete(['AGG'])) return p;
            break;
        case 'CDM':
            if (!returns(['SPY','EFA','LQD','HYG','VNQ','REM','TLT','GLD','BIL'], 252)) return p;
            break;
        case 'VAA':
            if (!returns(['SPY','EFA','EEM','AGG','LQD','SHY','IEF'], 252)) return p;
            break;
        case 'DAA':
            if (!returns(['SPY','IWM','QQQ','VGK','EWJ','EEM','VNQ','PDBC','GLD','TLT','HYG','LQD','SHY','IEF','VWO','BND'], 252)) return p;
            break;
        }
        return null;
    }

    calculateResult(strategy, now = Date.now()) {
        const issue = this.getDataIssue(strategy, now);
        if (issue) return { rows: [], issue };
        const rows = this.calculate(strategy);
        const total = rows.reduce((sum, row) => sum + row.allocation, 0);
        if (Math.abs(total - 1) > 1e-8 || rows.some(row =>
            !Number.isFinite(row.allocation) || row.allocation < 0 ||
            (row.allocation > 0 && !Number.isFinite(row.price))))
            return { rows: [], issue: '필요한 자산 또는 배분 결과가 완전하지 않습니다.' };
        return { rows, issue: null };
    }

    calculate(strategy) {
        const calculators = {
            PERM: this.calcPERM,
            KORETF: this.calcKORETF,
            KORETF_STABLE: this.calcKORETF_STABLE,
            KORETF_NEUTRAL: this.calcKORETF_NEUTRAL,
            KORETF_GROWTH: this.calcKORETF_GROWTH,
            LAA: this.calcLAA,
            RAA: this.calcRAA,
            GTAA: this.calcGTAA,
            PAA: this.calcPAA,
            DAA: this.calcDAA,
            VAA: this.calcVAA,
            FAA: this.calcFAA,
            AAA: this.calcAAA,
            DUAL: this.calcDUAL,
            CDM: this.calcCDM,
            ADM: this.calcADM,
            DGA: this.calcDGA,
            DYNBOND: this.calcDYNBOND
        };
        const calc = calculators[strategy];
        return calc ? calc.call(this) : [];
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = AllocationEngine;
}
