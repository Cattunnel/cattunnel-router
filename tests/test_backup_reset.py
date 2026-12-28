"""Backup, factory reset and crash-test recovery for the CatTunnel router script."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
CATTUNNEL = ROOT / "common" / "cattunnel"
CGI_API = ROOT / "entware/opt/share/cattunnel/www/cgi-bin/api"
ACL = ROOT / "openwrt/luci-app-cattunnel/root/usr/share/rpcd/acl.d/luci-app-cattunnel.json"


class BackupResetTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="ct-reset-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        self.trace = self.tmp / "trace"
        self.trace.touch()
        self.mounts = self.tmp / "mounts"
        self.mounts.touch()
        self.usb_root = self.tmp / "mnt"
        self.usb_root.mkdir()
        self.usb_disk = self.usb_root / "USB-DISK"
        self.usb_disk.mkdir()

        self.etc = self.tmp / "etc" / "cattunnel"
        self.opt = self.tmp / "opt"
        self.lib = self.opt / "lib"
        self.share = self.opt / "usr" / "share" / "cattunnel"
        self.run_dir = self.tmp / "run"
        self.etc.mkdir(parents=True)
        self.lib.mkdir(parents=True)
        self.share.mkdir(parents=True)
        self.run_dir.mkdir()
        shutil.copy2(ROOT / "common" / "upgrade.sh", self.share / "upgrade.sh")

        self.executable(self.bin / "iptables", 'echo "iptables $*" >> "$TRACE"\ncase " $* " in *" -C "*) exit 1 ;; esac\nexit 0\n')
        self.executable(self.bin / "ip6tables", 'echo "ip6tables $*" >> "$TRACE"\ncase " $* " in *" -C "*) exit 1 ;; esac\nexit 0\n')
        self.executable(self.bin / "ip", 'echo "ip $*" >> "$TRACE"\ncase " $* " in *" rule del "*) exit 1 ;; esac\nexit 0\n')
        self.executable(self.bin / "pgrep", 'exit 1\n')
        self.executable(self.bin / "logger", 'exit 0\n')
        self.executable(self.bin / "curl", 'exit 0\n')
        self.executable(self.bin / "lighttpd", 'echo "lighttpd $*" >> "$TRACE"\nexit 0\n')
        self.executable(self.bin / "mount", 'cat "$MOUNTS"\n')
        self.executable(self.bin / "ndmc", "cat <<'EOF'\nhost: PC\n mac: 02:00:00:00:00:02\n ip: 192.0.2.112\n hostname: Test-PC\nEOF\n")

        self.env = dict(os.environ)
        self.env.update(
            CATTUNNEL_ETC=str(self.etc),
            CATTUNNEL_LIB=str(self.lib),
            CATTUNNEL_SHARE=str(self.share),
            CATTUNNEL_RUN=str(self.run_dir),
            CATTUNNEL_USB_DIRS=str(self.usb_root),
            MOUNTS=str(self.mounts),
            TRACE=str(self.trace),
            PATH=f"{self.bin}:/usr/sbin:/usr/bin:/sbin:/bin",
        )
        self.env.pop("CATTUNNEL_BACKUP_DIR", None)
        self.populate()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def executable(self, path, source):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\n" + source, encoding="utf-8")
        path.chmod(0o755)

    def populate(self):
        (self.etc / "cattunnel.conf").write_text(
            "SUB_URL='https://example.org/api/ct/KEY'\n"
            "MODE='tun'\nSERVER='de'\nDEVICES='Test-PC'\n"
            "KILLSWITCH='on'\nDNS='tunnel'\nWEB='on'\n",
            encoding="utf-8",
        )
        (self.etc / "servers.bundle").write_text("@server de AAAA auto=0\n", encoding="utf-8")
        (self.etc / "age.key").write_text("AGE-SECRET-KEY-TEST\n", encoding="utf-8")
        (self.etc / "device.key").write_text("DEVICE-KEY-TEST\n", encoding="utf-8")
        (self.etc / "web.users").write_text("admin:$6$hash\n", encoding="utf-8")
        (self.etc / "direct.txt").write_text("example.net\n", encoding="utf-8")
        home = self.etc / "home"
        home.mkdir()
        (home / "home.conf").write_text("HOME_NAME='Дом'\n", encoding="utf-8")
        (home / "enabled").touch()
        (self.run_dir / "run.pid").write_text("12345\n", encoding="utf-8")
        (self.run_dir / "engine.log").write_text("previous log\n", encoding="utf-8")

    def run_ct(self, *args, check=True):
        return subprocess.run(
            ["sh", str(CATTUNNEL), *args],
            env=self.env,
            text=True,
            capture_output=True,
            check=check,
            timeout=30,
        )

    def mount_usb(self, writable=True):
        mode = "rw" if writable else "ro"
        self.mounts.write_text(f"/dev/sda1 on {self.usb_disk} type vfat ({mode},nosuid)\n", encoding="utf-8")

    def test_backup_prefers_usb_mount_and_keeps_permissions(self):
        self.mount_usb()
        result = self.run_ct("backup")
        self.assertIn("флешка", result.stdout)
        copies = list(self.usb_disk.glob("cattunnel-backup-*"))
        self.assertEqual(len(copies), 1)
        copy = copies[0]
        self.assertEqual((copy / "cattunnel.conf").read_text(), (self.etc / "cattunnel.conf").read_text())
        for name in ("servers.bundle", "age.key", "device.key", "web.users", "direct.txt"):
            self.assertEqual((copy / name).read_text(), (self.etc / name).read_text())
        self.assertEqual((copy / "home/home.conf").read_text(), (self.etc / "home/home.conf").read_text())
        self.assertFalse((copy / "backups").exists())
        self.assertEqual((copy / "age.key").stat().st_mode & 0o777, 0o600)
        self.assertFalse((self.etc / "backups").exists())

    def test_backup_detects_default_usb_mount_roots(self):
        import uuid
        usb_parent = Path("/tmp/mnt")
        created_parent = not usb_parent.exists()
        disk = usb_parent / f"ct-usb-{uuid.uuid4().hex[:8]}"
        try:
            usb_parent.mkdir(parents=True, exist_ok=True)
            disk.mkdir()
            self.mounts.write_text(f"/dev/sda1 on {disk} type vfat (rw,nosuid)\n", encoding="utf-8")
            env = dict(self.env)
            env.pop("CATTUNNEL_USB_DIRS", None)
            result = subprocess.run(
                ["sh", str(CATTUNNEL), "backup"],
                env=env, text=True, capture_output=True, check=True, timeout=20,
            )
            self.assertIn("флешка", result.stdout)
            self.assertIn(str(disk), result.stdout)
        finally:
            shutil.rmtree(disk, ignore_errors=True)
            if created_parent:
                usb_parent.rmdir()

    def test_backup_falls_back_to_internal_memory_without_usb(self):
        self.mount_usb(writable=False)
        result = self.run_ct("backup", "before")
        self.assertIn("внутренняя память", result.stdout)
        copies = list((self.etc / "backups").glob("cattunnel-backup-*-before"))
        self.assertEqual(len(copies), 1)
        copy = copies[0]
        self.assertEqual((copy / "cattunnel.conf").read_text(), (self.etc / "cattunnel.conf").read_text())
        self.assertFalse((copy / "backups").exists())
        self.assertEqual((copy / "age.key").stat().st_mode & 0o777, 0o600)

    def test_factory_reset_backs_up_stops_and_clears_state(self):
        self.mount_usb()
        result = self.run_ct("reset")
        self.assertIn("заводской сброс выполнен", result.stdout)
        self.assertIn("cattunnel restore", result.stdout)
        copies = list(self.usb_disk.glob("cattunnel-backup-*reset"))
        self.assertEqual(len(copies), 1)
        copy = copies[0]
        self.assertEqual((copy / "servers.bundle").read_text(), "@server de AAAA auto=0\n")
        self.assertEqual((copy / "home/home.conf").read_text(), "HOME_NAME='Дом'\n")

        left = sorted(p.name for p in self.etc.iterdir())
        self.assertEqual(left, [])
        self.assertFalse((self.run_dir / "run.pid").exists())
        self.assertFalse((self.run_dir / "engine.log").exists())
        trace = self.trace.read_text()
        self.assertIn("iptables -w -D FORWARD -j CATTUNNEL_KS", trace)
        self.assertIn("iptables -t mangle -D PREROUTING -j CATTUNNEL_DEV", trace)
        self.assertIn("iptables -D INPUT -p udp --dport 4433 -j ACCEPT", trace)
        self.assertIn("ip route flush table 218", trace)
        settings = self.run_ct("settings")
        self.assertIn("пока пусто", settings.stdout)
        listed = self.run_ct("list", check=False)
        self.assertNotEqual(listed.returncode, 0)
        self.assertIn("сначала cattunnel import", listed.stderr + listed.stdout)

    def test_reset_without_backup_removes_state_and_copy(self):
        (self.etc / "backups").mkdir()
        result = self.run_ct("reset", "--no-backup")
        self.assertIn("резервная копия не создавалась", result.stdout)
        self.assertEqual(sorted(p.name for p in self.etc.iterdir()), ["backups"])
        self.assertEqual(list((self.etc / "backups").iterdir()), [])

    def test_restore_latest_brings_back_exact_state_and_saves_previous(self):
        self.mount_usb()
        self.run_ct("backup")
        self.run_ct("reset")
        self.assertEqual(sorted(p.name for p in self.etc.iterdir()), [])
        result = self.run_ct("restore", "latest")
        self.assertIn("восстановлено из", result.stdout)
        for name in ("cattunnel.conf", "servers.bundle", "age.key", "device.key", "web.users", "direct.txt"):
            self.assertEqual((self.etc / name).read_text(), self.read_from_usb_copy(name))
        self.assertEqual((self.etc / "home/home.conf").read_text(), "HOME_NAME='Дом'\n")
        copies = sorted(self.usb_disk.glob("cattunnel-backup-*"), key=lambda p: p.stat().st_mtime)
        self.assertEqual(len(copies), 3)
        self.assertTrue(copies[-1].is_dir())

    def read_from_usb_copy(self, name):
        copy = next(p for p in sorted(self.usb_disk.glob("cattunnel-backup-*")) if (p / "servers.bundle").exists())
        return (copy / name).read_text()

    def test_crash_test_stuck_all_lan_guard_cleared_and_selected_devices_only(self):
        self.mount_usb()
        self.run_ct("backup", "per-device")
        per_device_copy = next(self.usb_disk.glob("cattunnel-backup-*-per-device"))
        self.run_ct("set", "DEVICES", "", "KILLSWITCH", "on")
        self.trace.write_text("", encoding="utf-8")
        self.run_ct("devices", "off")
        self.run_ct("firewall", "on")
        crash_trace = self.trace.read_text()
        self.assertIn("iptables -w -I FORWARD 1 -j CATTUNNEL_KS", crash_trace)
        self.assertIn("-A CATTUNNEL_KS -j DROP", crash_trace)

        self.run_ct("reset")
        self.assertEqual(sorted(p.name for p in self.etc.iterdir()), [])
        self.assertIn("DEVICES пусто", self.run_ct("devices", "status").stdout)

        self.run_ct("restore", "latest")
        self.assertEqual(json.loads(self.run_ct("json", "status").stdout)["devices"], "")
        self.run_ct("restore", str(per_device_copy))
        status = json.loads(self.run_ct("json", "status").stdout)
        self.assertEqual(status["devices"], "Test-PC")
        self.trace.write_text("", encoding="utf-8")
        self.run_ct("devices", "on", "de")
        mark_lines = [line for line in self.trace.read_text().splitlines() if "--mac-source" in line and "--set-mark 0x1801" in line]
        self.assertTrue(mark_lines)
        self.assertTrue(all("02:00:00:00:00:02" in line for line in mark_lines))

    def test_web_commands_are_whitelisted_in_cgi_and_acl(self):
        api = CGI_API.read_text(encoding="utf-8")
        acl = json.loads(ACL.read_text(encoding="utf-8"))
        write = acl["luci-app-cattunnel"]["write"]["file"]
        self.assertIn('"backup|"*', api)
        self.assertIn('"reset|"', api)
        self.assertIn('"restore|latest"', api)
        self.assertIn("trap '' HUP", api)
        for cmd in ("/usr/bin/cattunnel backup", "/usr/bin/cattunnel backup *",
                    "/usr/bin/cattunnel restore latest", "/usr/bin/cattunnel reset"):
            self.assertIn(cmd, write)
        settings_js = (ROOT / "openwrt/luci-app-cattunnel/htdocs/luci-static/resources/view/cattunnel/settings.js").read_text(encoding="utf-8")
        self.assertIn("'backup'", settings_js)
        self.assertIn("'reset'", settings_js)
        self.assertIn("'restore', 'latest'", settings_js)

    def test_cgi_exec_allows_backup_and_detaches_reset_restore(self):
        stub = self.tmp / "ct-stub"
        stub.write_text('#!/bin/sh\necho "$*" >> "$TRACE"\necho "backup: ok"\n', encoding="utf-8")
        stub.chmod(0o755)
        env = dict(self.env, CATTUNNEL_BIN=str(stub), REQUEST_METHOD="POST", HTTP_X_CATTUNNEL="1")
        body = "action=exec&cmd=/opt/bin/cattunnel&a0=backup"
        result = subprocess.run(
            ["sh", str(CGI_API)],
            env=dict(env, CONTENT_LENGTH=str(len(body))),
            input=body, text=True, capture_output=True, timeout=10,
        )
        self.assertIn('"code":0', result.stdout)
        self.assertEqual(json.loads(result.stdout.split("\n\n", 1)[1])["code"], 0)
        self.assertIn("backup: ok", result.stdout)
        self.assertEqual(self.trace.read_text().strip(), "backup")

        self.trace.write_text("", encoding="utf-8")
        body = "action=exec&cmd=/opt/bin/cattunnel&a0=reset"
        result = subprocess.run(
            ["sh", str(CGI_API)],
            env=dict(env, CONTENT_LENGTH=str(len(body))),
            input=body, text=True, capture_output=True, timeout=10,
        )
        self.assertIn('"code":0', result.stdout)
        self.assertIn("Запущено: reset", json.loads(result.stdout.split("\n\n", 1)[1])["stdout"])
        deadline = time.time() + 5
        while "reset" not in self.trace.read_text() and time.time() < deadline:
            time.sleep(0.1)
        self.assertEqual(self.trace.read_text().strip(), "reset")

        body = "action=exec&cmd=/opt/bin/cattunnel&a0=stop"
        result = subprocess.run(
            ["sh", str(CGI_API)],
            env=dict(env, CONTENT_LENGTH=str(len(body))),
            input=body, text=True, capture_output=True, timeout=10,
        )
        self.assertIn('"code":-1', result.stdout)
        self.assertIn("403 Forbidden", result.stdout)


if __name__ == "__main__":
    unittest.main()
