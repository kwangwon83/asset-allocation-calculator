import importlib.util
import unittest
import tempfile
import json
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("updater", Path(__file__).resolve().parents[1] / "scripts/update-prices.py")
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


class UpdateTests(unittest.TestCase):
    def test_alignment_requires_253(self):
        start = date(2025, 1, 1)
        one = {(start + timedelta(days=i)).isoformat(): 100 for i in range(260)}
        other = dict(list(one.items())[:253])
        self.assertEqual(updater.build_aligned_payload({"SPY": one, "QQQ": other})["meta"]["tradingDays"], 253)
        other.pop(next(iter(other)))
        with self.assertRaisesRegex(RuntimeError, "252 common"):
            updater.build_aligned_payload({"SPY": one, "QQQ": other})

    def test_independent_macro_updates_and_prior_date(self):
        prior = {"sp500_dividend_yield": {"date": "2026-09-14", "value": 1.06}}
        limited = HTTPError(updater.SP500_DIVIDEND_YIELD_URL, 429, "Too Many Requests", None, None)
        with patch.object(updater, "fetch_unemployment", return_value=[{"date": "2026-11-01", "value": 4.1}]), \
             patch.object(updater, "fetch_t10y3m_spread", return_value={"date": "2026-12-01", "value": 1.01}), \
             patch.object(updater, "fetch_sp500_dividend_yield", side_effect=limited):
            data, failed = updater.build_economic_payload({"SPY": [100] * 253}, prior)
        self.assertEqual(failed, ["sp500_dividend_yield"])
        self.assertEqual(data["unemployment"][-1]["date"], "2026-11-01")
        self.assertEqual(data["t10y3m_spread"]["value"], 1.01)
        self.assertEqual(data["sp500_dividend_yield"], prior["sp500_dividend_yield"])

    def test_partial_run_keeps_price_file_and_updates_other_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            prices = Path(directory) / "prices.json"
            economic = Path(directory) / "economic.json"
            original = {"SPY": [100] * 253, "meta": {"dateRange": {"to": "2026-12-02"}}}
            prices.write_text(json.dumps(original))
            with patch.object(updater, "OUTPUT_PATH", prices), \
                 patch.object(updater, "ECONOMIC_OUTPUT_PATH", economic), \
                 patch.object(updater, "TICKERS", ["SPY"]), \
                 patch.object(updater.time, "sleep"), \
                 patch.object(updater, "fetch_ticker", return_value=None), \
                 patch.object(updater, "fetch_unemployment", return_value=[{"date": "2026-10-01", "value": 4.1}]), \
                 patch.object(updater, "fetch_t10y3m_spread", return_value={"date": "2026-12-01", "value": 1.01}), \
                 patch.object(updater, "fetch_sp500_dividend_yield", side_effect=TimeoutError):
                self.assertEqual(updater.main(), updater.PARTIAL_UPDATE_EXIT)
            self.assertEqual(json.loads(prices.read_text()), original)
            updated = json.loads(economic.read_text())
            self.assertEqual(updated["unemployment"][-1]["date"], "2026-10-01")
            self.assertIsNone(updated["sp500_dividend_yield"])

    def test_dividend_requires_real_date(self):
        with patch.object(updater, "_http_get_text", return_value="Current S&P 500 Dividend Yield 1.12%"):
            with self.assertRaisesRegex(RuntimeError, "observation date"):
                updater.fetch_sp500_dividend_yield()
        with patch.object(updater, "_http_get_text", return_value="Current S&P 500 Dividend Yield 1.12% Updated December 1, 2026"):
            self.assertEqual(updater.fetch_sp500_dividend_yield()["date"], "2026-12-01")

    def test_yield_proxy_requires_same_date(self):
        with patch.object(updater, "_http_get_text", side_effect=TimeoutError()), \
             patch.object(updater, "fetch_yahoo_yield_history", side_effect=[
                {"2026-12-01": 4, "2026-12-02": 4.2}, {"2026-12-01": 3}
             ]):
            result = updater.fetch_t10y3m_spread()
        self.assertEqual((result["date"], result["value"]), ("2026-12-01", 1))


if __name__ == "__main__":
    unittest.main()
