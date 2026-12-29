"""Regression tests for tests/harness.py's cross-worktree browser lock.

Run: py -3 tests/test_browser_lock.py
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import harness


class BrowserLockTests(unittest.TestCase):
    def setUp(self):
        harness.release_browser_lock()
        self._tmp = tempfile.TemporaryDirectory()
        self.lock = pathlib.Path(self._tmp.name) / "frosthold-browser.lock"
        self._old_path = os.environ.get("FROSTHOLD_BROWSER_LOCK_PATH")
        os.environ["FROSTHOLD_BROWSER_LOCK_PATH"] = str(self.lock)

    def tearDown(self):
        harness.release_browser_lock()
        if self._old_path is None:
            os.environ.pop("FROSTHOLD_BROWSER_LOCK_PATH", None)
        else:
            os.environ["FROSTHOLD_BROWSER_LOCK_PATH"] = self._old_path
        self._tmp.cleanup()

    def _seed_lock(self, payload):
        self.lock.write_text(json.dumps(payload, ensure_ascii=False) + "\n", encoding="utf-8")

    def test_acquire_writes_holder_metadata_and_release_removes_it(self):
        release = harness.acquire_browser_lock(timeout=1)
        data = json.loads(self.lock.read_text(encoding="utf-8"))
        self.assertEqual(data["pid"], os.getpid())
        self.assertTrue(data["token"])
        self.assertEqual(data["tag"], pathlib.Path(sys.argv[0]).stem or "browser")
        release()
        self.assertFalse(self.lock.exists())

    def test_wait_times_out_with_holder_info(self):
        self._seed_lock({"pid": os.getpid(), "token": "other", "tag": "audit", "cwd": os.getcwd(),
                         "started": time.time()})
        before = self.lock.read_text(encoding="utf-8")
        with self.assertRaises(TimeoutError) as cm:
            harness.acquire_browser_lock(timeout=0.2)
        msg = str(cm.exception)
        self.assertIn("pid", msg)
        self.assertIn("tag audit", msg)
        self.assertEqual(self.lock.read_text(encoding="utf-8"), before, "waiting must not touch the holder's lock")

    def test_dead_holder_lock_is_broken(self):
        dead = subprocess.run([sys.executable, "-c", "import os; print(os.getpid())"],
                              capture_output=True, text=True, check=True)
        dead_pid = int(dead.stdout.strip())
        # legacy plain-text lock format from an older run whose process is gone
        self.lock.write_text(f"{dead_pid} 0 browser\n", encoding="utf-8")
        release = harness.acquire_browser_lock(timeout=1)
        self.assertEqual(json.loads(self.lock.read_text(encoding="utf-8"))["pid"], os.getpid())
        release()

    def test_release_does_not_delete_another_holders_lock(self):
        release = harness.acquire_browser_lock(timeout=1)
        self._seed_lock({"pid": os.getpid(), "token": "someone-else", "tag": "x", "cwd": "", "started": time.time()})
        release()
        self.assertTrue(self.lock.exists())
        self.assertEqual(json.loads(self.lock.read_text(encoding="utf-8"))["token"], "someone-else")

    def test_heartbeat_refreshes_mtime(self):
        old_interval = harness._LOCK_HEARTBEAT_SEC
        harness._LOCK_HEARTBEAT_SEC = 0.05
        try:
            release = harness.acquire_browser_lock(timeout=1)
            t0 = self.lock.stat().st_mtime_ns
            time.sleep(0.3)
            t1 = self.lock.stat().st_mtime_ns
            self.assertGreater(t1, t0)
            release()
        finally:
            harness._LOCK_HEARTBEAT_SEC = old_interval

    def test_other_process_waits_then_gets_lock_after_release(self):
        release = harness.acquire_browser_lock(timeout=1)
        child = (
            "import sys, time; sys.path.insert(0, r'" + str(pathlib.Path(__file__).resolve().parent) + "');"
            "import harness; t=time.time(); r=harness.acquire_browser_lock(timeout=2);"
            "print('acquired %.2f' % (time.time()-t)); r()"
        )
        env = dict(os.environ, FROSTHOLD_BROWSER_LOCK_PATH=str(self.lock))
        proc = subprocess.Popen([sys.executable, "-c", child], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, env=env)
        time.sleep(0.4)
        self.assertIsNone(proc.poll(), "child must wait while the parent holds the lock")
        release()
        out, err = proc.communicate(timeout=10)
        self.assertEqual(proc.returncode, 0, err)
        self.assertIn("acquired", out)
        waited = float([line for line in out.splitlines() if line.startswith("acquired")][-1].split()[1])
        self.assertGreaterEqual(waited, 0.3)
        self.assertFalse(self.lock.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)