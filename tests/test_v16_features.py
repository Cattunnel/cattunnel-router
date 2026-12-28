import json
import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
CATTUNNEL = ROOT / "common" / "cattunnel"
HOME_BIN_X64 = pathlib.Path.home() / "tt-build" / "router-bin" / "cattunnel-home-x86_64"


class V16RouterTests(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix="ct16-test-"))
        self.etc = self.tmp / "etc"
        self.lib = self.tmp / "lib"
        self.run_dir = self.tmp / "run"
        self.etc.mkdir()
        self.lib.mkdir()
        self.run_dir.mkdir()

        # Minimal mock engine supporting --version and --decode-deeplink
        self.engine = self.lib / "trusttunnel_client"
        self.engine.write_text(
            "#!/bin/sh\n"
            "case \"$1\" in\n"
            "  --version) echo 'trusttunnel_client 1.6.0-test'; exit 0 ;;\n"
            "  --decode-deeplink)\n"
            "    uri=\"$2\"\n"
            "    [ \"$uri\" = - ] && IFS= read -r uri\n"
            "    case \"$uri\" in\n"
            "      *HOME*)\n"
            "        cat <<'EOF'\n"
            "[endpoint]\n"
            "name = \"My Home\"\n"
            "hostname = \"home.example.org\"\n"
            "addresses = []\n"
            "username = \"user\"\n"
            "password = \"pass\"\n"
            "upstream_protocol = \"http3\"\n"
            "tls_profile = \"chrome\"\n"
            "[endpoint.p2p]\n"
            "enabled = true\n"
            "key = \"CzBVep/E6Q4zWH2ix+wRNluApcrvFDleg6jN8hc8YYY=\"\n"
            "mask = true\n"
            "rendezvous = [\"192.0.2.10:3478\"]\n"
            "EOF\n"
            "        exit 0 ;;\n"
            "      *ORD*)\n"
            "        cat <<'EOF'\n"
            "[endpoint]\n"
            "name = \"NineLives DE\"\n"
            "hostname = \"de.example.org\"\n"
            "addresses = [\"198.51.100.5:443\"]\n"
            "username = \"u\"\n"
            "password = \"p\"\n"
            "upstream_protocol = \"http2\"\n"
            "tls_profile = \"firefox\"\n"
            "anti_dpi_mode = 4\n"
            "xhttp_enable = true\n"
            "xhttp_path = \"/api/v2/\"\n"
            "pad_mode = \"tls\"\n"
            "pad_scheme = \"s1=80-240\"\n"
            "EOF\n"
            "        exit 0 ;;\n"
            "      *) echo 'invalid link' >&2; exit 1 ;;\n"
            "    esac ;;\n"
            "esac\n"
            "exit 0\n",
            encoding="utf-8",
        )
        self.engine.chmod(0o755)

        if HOME_BIN_X64.exists():
            shutil.copy2(HOME_BIN_X64, self.lib / "cattunnel-home")
            (self.lib / "cattunnel-home").chmod(0o755)

        self.env = os.environ.copy()
        self.env["CATTUNNEL_ETC"] = str(self.etc)
        self.env["CATTUNNEL_LIB"] = str(self.lib)
        self.env["CATTUNNEL_RUN"] = str(self.run_dir)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_ct(self, *args, check=True):
        return subprocess.run(
            ["sh", str(CATTUNNEL), *args],
            env=self.env,
            text=True,
            capture_output=True,
            check=check,
        )

    def test_manual_keys_p2p_and_overrides_placement(self):
        r1 = self.run_ct("add-link", "tt://?HOME_LINK")
        self.assertIn("m-myhome", r1.stdout)
        r2 = self.run_ct("add-link", "tt://?ORD_LINK")
        self.assertIn("m-ninelivesde", r2.stdout)

        # Verify servers JSON reports both manual keys, p2p flag, and 1.6 sub settings
        servers = json.loads(self.run_ct("json", "servers").stdout)
        by_key = {s["key"]: s for s in servers}
        self.assertTrue(by_key["m-myhome"]["manual"])
        self.assertTrue(by_key["m-myhome"]["p2p"])
        self.assertFalse(by_key["m-ninelivesde"]["p2p"])
        self.assertTrue(by_key["m-ninelivesde"]["auto"])
        self.assertTrue(by_key["m-ninelivesde"]["sub"]["xhttp"])
        self.assertEqual(by_key["m-ninelivesde"]["sub"]["pad_mode"], "tls")

        # Set 1.6 overrides on P2P home key and verify [endpoint] keys stay BEFORE [endpoint.p2p]
        self.run_ct("use", "m-myhome")
        self.run_ct(
            "set",
            "PQ_TLS", "off",
            "OVR_PAD_MODE", "tls",
            "OVR_P2P_MASK", "off",
            "OVR_KEEPALIVE", "60",
            "OVR_KEEPALIVE_SIG", "ping",
        )
        cfg = self.run_ct("config").stdout
        self.assertIn("post_quantum_group_enabled = false", cfg)
        ep_idx = cfg.index("[endpoint]")
        p2p_idx = cfg.index("[endpoint.p2p]")
        pad_idx = cfg.index('pad_mode = "tls"')
        ka_idx = cfg.index("keepalive_interval_secs = 60")
        self.assertGreater(pad_idx, ep_idx)
        self.assertLess(pad_idx, p2p_idx)
        self.assertLess(ka_idx, p2p_idx)
        self.assertIn("mask = false", cfg[p2p_idx:])

        # Chain validation: hop2 cannot be P2P, hop1 can be P2P
        bad_chain = self.run_ct("chain", "set", "m-ninelivesde", "m-myhome", check=False)
        self.assertNotEqual(bad_chain.returncode, 0)
        ok_chain = self.run_ct("chain", "set", "m-myhome", "m-ninelivesde")
        self.assertIn("m-myhome", ok_chain.stdout)
        st = json.loads(self.run_ct("json", "status").stdout)
        self.assertTrue(st["chain"])
        self.assertEqual(st["chain_hop1"], "m-myhome")
        self.assertEqual(st["chain_hop2"], "m-ninelivesde")
        self.assertFalse(st["pq_tls"])

        # Delete manual key cleans up chain
        self.run_ct("del-link", "m-myhome")
        st2 = json.loads(self.run_ct("json", "status").stdout)
        self.assertFalse(st2["chain"])

    @unittest.skipUnless(HOME_BIN_X64.exists(), "cattunnel-home-x86_64 not built")
    def test_p2p_home_setup_link_qr_and_derived_keys(self):
        self.run_ct("home", "setup")
        self.run_ct(
            "home", "set",
            "HOME_NAME", "Роутер Дом",
            "HOME_PORT", "4433",
            "HOME_RENDEZVOUS", "192.0.2.10:3478 198.51.100.20:3478",
            "HOME_KNOWN", "203.0.113.7:4433",
            "HOME_MASK", "on",
        )
        home = json.loads(self.run_ct("json", "home").stdout)
        self.assertTrue(home["installed"])
        self.assertEqual(home["name"], "Роутер Дом")
        self.assertEqual(home["port"], 4433)
        self.assertEqual(len(home["rendezvous"]), 2)
        self.assertTrue(all(len(r["derived_key"]) == 44 for r in home["rendezvous"]))
        self.assertNotEqual(home["rendezvous"][0]["derived_key"], home["rendezvous"][1]["derived_key"])
        self.assertTrue(home["link"].startswith("tt://?"))

        # Verify vpn.toml writes rendezvous as TOML list (0x7A = 1 requirement for Android 1.6)
        vpn_toml = (self.etc / "home" / "vpn.toml").read_text(encoding="utf-8")
        self.assertIn('rendezvous = ["192.0.2.10:3478", "198.51.100.20:3478"]', vpn_toml)
        self.assertIn("allow_private_network_connections = false", vpn_toml)

        # Verify key rotation changes both link and derived keys
        old_link = home["link"]
        old_dk = home["rendezvous"][0]["derived_key"]
        self.run_ct("home", "regen-key")
        home2 = json.loads(self.run_ct("json", "home").stdout)
        self.assertNotEqual(home2["link"], old_link)
        self.assertNotEqual(home2["rendezvous"][0]["derived_key"], old_dk)
        self.assertEqual(home2["rendezvous_via"], "direct")

        # Verify HOME_RENDEZVOUS_VIA=direct excludes rendezvous IPs from VPN client TUN config,
        # while HOME_RENDEZVOUS_VIA=vpn routes them inside VPN.
        self.run_ct("add-link", "tt://?ORD_LINK")
        self.run_ct("use", "m-ninelivesde")
        self.run_ct("set", "MODE", "tun")
        (self.etc / "home" / "enabled").write_text("", encoding="utf-8")
        cfg_direct = self.run_ct("config").stdout
        self.assertIn("192.0.2.10/32", cfg_direct)
        self.assertIn("198.51.100.20/32", cfg_direct)

        self.run_ct("home", "set", "HOME_RENDEZVOUS_VIA", "vpn")
        home3 = json.loads(self.run_ct("json", "home").stdout)
        self.assertEqual(home3["rendezvous_via"], "vpn")
        cfg_vpn = self.run_ct("config").stdout
        self.assertNotIn("192.0.2.10/32", cfg_vpn)
        self.assertNotIn("198.51.100.20/32", cfg_vpn)

    def test_web_views_syntax_and_experimental_p2p_notice(self):
        views_dir = ROOT / "openwrt" / "luci-app-cattunnel" / "htdocs" / "luci-static" / "resources"
        js_files = [
            views_dir / "cattunnel" / "common.js",
            views_dir / "cattunnel" / "qr.js",
            views_dir / "view" / "cattunnel" / "status.js",
            views_dir / "view" / "cattunnel" / "servers.js",
            views_dir / "view" / "cattunnel" / "home.js",
            views_dir / "view" / "cattunnel" / "settings.js",
            views_dir / "view" / "cattunnel" / "diagnostics.js",
            views_dir / "view" / "cattunnel" / "help.js",
            ROOT / "entware" / "opt" / "share" / "cattunnel" / "www" / "luci-shim.js",
        ]
        for f in js_files:
            src = f.read_text(encoding="utf-8")
            # Strip LuCI 'require ...'; directives only if needed — valid JS string literals anyway!
            r = subprocess.run(
                ["node", "-e", "new Function(require('fs').readFileSync(process.argv[1],'utf8'))", str(f)],
                text=True,
                capture_output=True,
            )
            self.assertEqual(r.returncode, 0, f"JS syntax error in {f}: {r.stderr}")

        home_js = (views_dir / "view" / "cattunnel" / "home.js").read_text(encoding="utf-8")
        self.assertIn("P2P — экспериментальный режим", home_js)


if __name__ == "__main__":
    unittest.main()
