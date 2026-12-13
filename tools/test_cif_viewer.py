import json
import os
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer

import cif_viewer_server as cvs


class CifViewerTests(unittest.TestCase):
    def test_parse_diamond_si_cif(self):
        cif_path = os.path.join(os.path.dirname(__file__), "sample_Si.cif")
        with open(cif_path, encoding="utf-8") as fh:
            text = fh.read()
        struct = cvs.parse_cif_text(text, "Si")
        self.assertEqual(struct["cell"]["a"], 5.4309)
        self.assertEqual(struct["spaceGroup"], "F d -3 m")
        # Diamond cubic Si conventional cell contains 8 atoms
        self.assertEqual(len(struct["atoms"]), 8)
        self.assertTrue(all(a["element"] == "Si" for a in struct["atoms"]))
        self.assertAlmostEqual(struct["cell"]["volume"], 5.4309 ** 3, places=1)

    def test_triclinic_cell_and_export_html(self):
        sample = """data_triclinic_test
_cell_length_a 4.0(1)
_cell_length_b 5.0
_cell_length_c 6.0
_cell_angle_alpha 80
_cell_angle_beta 85
_cell_angle_gamma 75
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Cu1 Cu 0.0 0.0 0.0
O1 O 0.5 0.5 0.5
"""
        struct = cvs.parse_cif_text(sample, "Triclinic")
        self.assertEqual(len(struct["atoms"]), 2)
        self.assertLess(struct["cell"]["volume"], 120.0)
        html = cvs.render_viewer_html(struct, server_mode=False)
        self.assertIn("triclinic_test", html)
        self.assertIn("<canvas id=\"canvas\">", html)
        self.assertIn('"serverMode": false', html)

    def test_http_endpoints_and_export(self):
        vault_dir = os.path.dirname(__file__)
        server = ThreadingHTTPServer(("127.0.0.1", 0), cvs.create_handler(vault_dir))
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(f"http://127.0.0.1:{port}/health", timeout=3) as resp:
                self.assertEqual(resp.status, 200)
                self.assertTrue(json.loads(resp.read().decode("utf-8"))["ok"])

            with opener.open(f"http://127.0.0.1:{port}/api/files", timeout=3) as resp:
                files = json.loads(resp.read().decode("utf-8"))["files"]
                self.assertTrue(any("sample_Si.cif" in f["id"] for f in files))

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/export-html",
                data=json.dumps({"cif": cvs.BUILTIN_CIFS["builtin:BaTiO3"]["cif"], "name": "BaTiO3"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            with opener.open(req, timeout=3) as resp:
                html = resp.read().decode("utf-8")
                self.assertIn("BaTiO3", html)
                self.assertIn('"serverMode": false', html)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
