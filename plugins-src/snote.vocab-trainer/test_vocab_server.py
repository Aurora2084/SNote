import json
import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vocab_server


class VocabServerTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "vocab.db"
        self.builtin_dict = Path(__file__).resolve().parent / "builtin_dict.json"
        self.db = vocab_server.VocabDatabase(self.db_path, self.builtin_dict)

    def tearDown(self):
        self.db.close()
        self.tmpdir.cleanup()

    def test_separate_database_and_builtin_dict_seeded(self):
        self.assertTrue(self.db_path.exists())
        stats = self.db.get_stats()
        self.assertGreaterEqual(stats["dict_count"], 150)
        self.assertGreaterEqual(stats["vocab_count"], 10)
        self.assertGreater(stats["link_count"], 0)

    def test_bidirectional_links_and_unlinked_mentions(self):
        a = self.db.add_or_get_word("alpha_term", meaning_zh="测试词A", notes="参见 [[beta_term]] 的性质")
        b = self.db.get_word_by_name("beta_term")
        self.assertIsNotNone(b)

        links_a = self.db.get_word_links(a["id"])
        self.assertTrue(any(x["word"] == "beta_term" for x in links_a["outgoing"]))

        links_b = self.db.get_word_links(b["id"])
        self.assertTrue(any(x["word"] == "alpha_term" for x in links_b["backlinks"]))

        # Unlinked mention detection & conversion
        c = self.db.add_or_get_word("gamma_term", meaning_zh="测试词C", notes="这里提到了 alpha_term 但未加双链")
        links_a2 = self.db.get_word_links(a["id"])
        self.assertTrue(any(m["source_word_id"] == c["id"] for m in links_a2["unlinked_mentions"]))

        self.db.link_unlinked_mention(c["id"], "alpha_term")
        links_a3 = self.db.get_word_links(a["id"])
        self.assertTrue(any(x["word"] == "gamma_term" for x in links_a3["backlinks"]))

    def test_sm2_scheduling(self):
        w = self.db.add_or_get_word("sm2_probe", meaning_zh="间隔测试")
        res1 = self.db.submit_review(w["id"], 3)  # Good
        self.assertEqual(res1["next"]["repetitions"], 1)
        self.assertEqual(res1["next"]["interval_days"], 1.0)

        res2 = self.db.submit_review(w["id"], 4)  # Easy
        self.assertEqual(res2["next"]["repetitions"], 2)
        self.assertGreaterEqual(res2["next"]["interval_days"], 4.0)

        res_again = self.db.submit_review(w["id"], 1)  # Again
        self.assertEqual(res_again["next"]["repetitions"], 0)
        self.assertEqual(res_again["next"]["status"], "learning")

    def test_import_local_dictionary_formats(self):
        csv_text = "word,phonetic,translation,pos,tag\nquasar,/ˈkweɪzɑːr/,类星体,n.,Astronomy\n"
        res_csv = self.db.import_dictionary_text(csv_text, "custom.csv")
        self.assertEqual(res_csv["imported"], 1)
        found = self.db.lookup_dict("quasar")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["meaning_zh"], "类星体")

        tsv_text = "soliton\t/ˈsɒlɪtɒn/\t孤立子\tn.\n"
        res_tsv = self.db.import_dictionary_text(tsv_text, "physics.tsv")
        self.assertEqual(res_tsv["imported"], 1)
        found_tsv = self.db.lookup_dict("孤立子")
        self.assertEqual(found_tsv[0]["word"], "soliton")

        json_text = json.dumps([{"word": "anyon", "meaning_zh": "任意子", "tags": ["Physics"]}], ensure_ascii=False)
        res_json = self.db.import_dictionary_text(json_text, "extra.json")
        self.assertEqual(res_json["imported"], 1)
        self.assertEqual(self.db.lookup_dict("anyon")[0]["meaning_zh"], "任意子")

    def test_forgetting_curve_smart_select(self):
        import time

        now = int(time.time())
        fresh = self.db.add_or_get_word("fresh_word", meaning_zh="刚复习")
        stale = self.db.add_or_get_word("stale_word", meaning_zh="快遗忘")

        # Mark fresh_word as just reviewed with 10-day interval
        self.db.conn.execute(
            "UPDATE srs_cards SET interval_days = 10, last_reviewed_at = ?, status = 'review' WHERE word_id = ?",
            (now - 60, fresh["id"]),
        )
        # Mark stale_word as reviewed 5 days ago with 1-day interval and 2 lapses
        self.db.conn.execute(
            "UPDATE srs_cards SET interval_days = 1, lapses = 2, last_reviewed_at = ?, status = 'learning' WHERE word_id = ?",
            (now - 5 * 86400, stale["id"]),
        )
        self.db.conn.commit()

        res = self.db.smart_select_words(count=50, fill_from_dict=False)
        words_order = [c["word"] for c in res["cards"]]
        self.assertIn("stale_word", words_order)
        self.assertIn("fresh_word", words_order)
        self.assertLess(words_order.index("stale_word"), words_order.index("fresh_word"))
        stale_card = next(c for c in res["cards"] if c["word"] == "stale_word")
        fresh_card = next(c for c in res["cards"] if c["word"] == "fresh_word")
        self.assertGreater(stale_card["forgetting"]["weight"], fresh_card["forgetting"]["weight"])
        self.assertLess(stale_card["forgetting"]["retention"], fresh_card["forgetting"]["retention"])

    def test_random_select_modes_and_tags(self):
        # 1. Pool='vocab': strictly selects from existing words without adding new words
        vocab_before = self.db.get_stats()["vocab_count"]
        res_vocab = self.db.random_select_words(count=5, pool="vocab")
        self.assertEqual(res_vocab["summary"]["mode"], "random")
        self.assertEqual(res_vocab["summary"]["pool"], "vocab")
        self.assertEqual(res_vocab["summary"]["selected_count"], 5)
        self.assertEqual(res_vocab["summary"]["newly_added"], 0)
        self.assertEqual(self.db.get_stats()["vocab_count"], vocab_before)
        for card in res_vocab["cards"]:
            self.assertEqual(card["selection_mode"], "random")
            self.assertIn("forgetting", card)
            self.assertIn("preview_intervals", card)
            self.assertIn("links", card)

        # 2. Pool='new_dict' with tag filter: pulls unlearned words matching tag and adds to vocab
        res_new = self.db.random_select_words(count=8, tag="TOEFL", pool="new_dict")
        self.assertEqual(res_new["summary"]["selected_count"], 8)
        self.assertEqual(res_new["summary"]["newly_added"], 8)
        self.assertEqual(self.db.get_stats()["vocab_count"], vocab_before + 8)
        for card in res_new["cards"]:
            self.assertIn("TOEFL", card["tags"])

        # 3. Pool='all': uniform random across words U local_dict, produces distinct draws
        draw_a = [c["word"] for c in self.db.random_select_words(count=12, pool="all")["cards"]]
        draw_b = [c["word"] for c in self.db.random_select_words(count=12, pool="all")["cards"]]
        self.assertEqual(len(draw_a), 12)
        self.assertEqual(len(set(draw_a)), 12)
        self.assertEqual(len(draw_b), 12)
        self.assertNotEqual(draw_a, draw_b)

        # 4. Fallback when new_dict tag has fewer remaining unlearned words than requested
        self.db.import_dictionary_text(
            json.dumps(
                [
                    {"word": "rare_term_one", "meaning_zh": "稀有词1", "tags": ["RareTag"]},
                    {"word": "rare_term_two", "meaning_zh": "稀有词2", "tags": ["RareTag"]},
                ],
                ensure_ascii=False,
            ),
            "rare.json",
        )
        res_rare_1 = self.db.random_select_words(count=2, tag="RareTag", pool="new_dict")
        self.assertEqual(res_rare_1["summary"]["newly_added"], 2)
        # Second draw on exhausted tag falls back to existing vocab words with that tag
        res_rare_2 = self.db.random_select_words(count=2, tag="RareTag", pool="new_dict")
        self.assertEqual(res_rare_2["summary"]["selected_count"], 2)
        self.assertEqual(res_rare_2["summary"]["newly_added"], 0)
        self.assertEqual({c["word"] for c in res_rare_2["cards"]}, {"rare_term_one", "rare_term_two"})

    def test_random_http_endpoints(self):
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer

        static_dir = Path(__file__).resolve().parent / "static"
        server = ThreadingHTTPServer(("127.0.0.1", 0), vocab_server.make_handler(self.db, static_dir))
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            base = f"http://127.0.0.1:{port}"
            # POST /api/study/random-select
            req = urllib.request.Request(
                f"{base}/api/study/random-select",
                data=json.dumps({"count": 6, "tag": "考研英一", "pool": "new_dict"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with opener.open(req, timeout=5) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(payload["summary"]["selected_count"], 6)
            self.assertEqual(payload["summary"]["pool"], "new_dict")
            self.assertTrue(all("考研英一" in c["tags"] for c in payload["cards"]))

            # GET /api/study/random
            with opener.open(f"{base}/api/study/random?count=4&pool=vocab", timeout=5) as resp:
                get_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(get_payload["summary"]["selected_count"], 4)
            self.assertEqual(get_payload["summary"]["newly_added"], 0)

            # GET /api/dict/search?random=1
            with opener.open(f"{base}/api/dict/search?limit=10&random=1", timeout=5) as resp:
                dict_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(len(dict_payload["items"]), 10)

            # POST /api/deck/add-tag with random=True
            deck_req = urllib.request.Request(
                f"{base}/api/deck/add-tag",
                data=json.dumps({"tag": "TOEFL", "limit": 5, "random": True}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with opener.open(deck_req, timeout=5) as resp:
                deck_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(deck_payload["added"], 5)

            # GET /api/health
            with opener.open(f"{base}/api/health", timeout=5) as resp:
                health = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(health["ok"])
            self.assertEqual(health["service"], "snote.vocab-trainer")
        finally:
            server.shutdown()
            server.server_close()

    def test_exclusive_port_binding_blocks_duplicate_listener(self):
        static_dir = Path(__file__).resolve().parent / "static"
        handler = vocab_server.make_handler(self.db, static_dir)
        srv1 = vocab_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = srv1.server_address[1]
        try:
            with self.assertRaises(OSError):
                srv2 = vocab_server.ExclusiveThreadingHTTPServer(("127.0.0.1", port), handler)
                srv2.server_close()
        finally:
            srv1.server_close()


if __name__ == "__main__":
    unittest.main()
