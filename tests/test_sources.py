import io
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import sources


def failure(code, headers, body=b""):
    return urllib.error.HTTPError(sources.GH, code, "Forbidden", headers, io.BytesIO(body))


class GitHubLimitTest(unittest.TestCase):
    def setUp(self):
        self.sleep = self.enterContext(patch.object(sources.time, "sleep"))
        self.enterContext(patch.object(sources.time, "time", return_value=1000.5))
        self.urlopen = self.enterContext(patch.object(sources.urllib.request, "urlopen"))
        self.log = self.enterContext(patch("sys.stderr", new_callable=io.StringIO))

    def test_search_resumes_same_page_after_reset(self):
        limit = failure(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1020",
                              "X-RateLimit-Resource": "search"})
        self.urlopen.side_effect = [
            io.BytesIO(b'{"total_count":101,"items":[1]}'),
            limit,
            io.BytesIO(b'{"total_count":101,"items":[2]}'),
        ]
        start = sources.parse_time("2026-12-01T00:00:00Z")
        end = sources.parse_time("2026-12-30T00:00:00Z")
        self.assertEqual(list(sources.github_search("test", start, end)), [1, 2])
        first, blocked, replay = [call.args[0].full_url for call in self.urlopen.call_args_list]
        self.assertNotEqual(first, blocked)
        self.assertEqual(blocked, replay)
        self.sleep.assert_called_once_with(21)
        self.assertIn("GitHub search rate limit", self.log.getvalue())

    def test_retry_after_and_secondary_limit(self):
        self.urlopen.side_effect = [
            failure(429, {"Retry-After": "9"}),
            failure(403, {}, b'{"message":"You have exceeded a secondary rate limit."}'),
            io.BytesIO(b'[]'),
        ]
        self.assertEqual(sources.get(sources.GH), [])
        self.assertEqual([call.args[0] for call in self.sleep.call_args_list], [9, 120])

    def test_no_retry_for_access_denied_long_wait_or_unrelated_forge(self):
        for url, error in [
            (sources.GH, failure(403, {}, b'{"message":"Resource not accessible by integration"}')),
            (sources.GH, failure(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "3500"})),
            (sources.FJ, failure(403, {"Retry-After": "5"})),
        ]:
            with self.subTest(url=url, headers=error.headers):
                self.urlopen.side_effect = error
                with self.assertRaises(urllib.error.HTTPError):
                    sources.get(url)
                self.sleep.assert_not_called()

    def test_persistent_rate_limit_stops_after_three_attempts(self):
        self.urlopen.side_effect = failure(403, {"Retry-After": "5"})
        with self.assertRaises(urllib.error.HTTPError):
            sources.get(sources.GH)
        self.assertEqual(self.urlopen.call_count, 3)
        self.assertEqual(self.sleep.call_count, 2)


if __name__ == "__main__":
    unittest.main()
