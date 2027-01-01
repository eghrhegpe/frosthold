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
        self.assertEqual(list(harness._queue_dir(self.lock).glob("*.ticket")), [], "acquired holder must not keep a queue ticket")
        release()
        self.assertFalse(self.lock.exists())
        self.assertEqual(list(harness._queue_dir(self.lock).glob("*.ticket")), [])

    def test_wait_times_out_with_holder_info(self):
        self._seed_lock({"pid": os.getpid(), "token": "other", "tag": "audit", "cwd": os.getcwd(),
                         "started": time.time()})
        before = self.lock.read_text(encoding="utf-8")
        with self.assertRaises(TimeoutError) as cm:
            harness.acquire_browser_lock(timeout=0.2)
        msg = str(cm.exception)
        self.assertIn("pid", msg)
        self.assertIn("tag audit", msg)
        self.assertIn("等待执行时段超时", msg)
        self.assertEqual(cm.exception.phase, "holder")
        self.assertEqual(cm.exception.queue_position, 1)
        self.assertGreaterEqual(cm.exception.holder_wait_s, 0.15)
        self.assertEqual(self.lock.read_text(encoding="utf-8"), before, "waiting must not touch the holder's lock")
        self.assertFalse(self.lock.exists() and json.loads(self.lock.read_text(encoding="utf-8")).get("token") != "other")
        self.assertEqual(list(harness._queue_dir(self.lock).glob("*.ticket")), [], "timeout must leave no stale ticket")

    def test_waiting_ticket_keeps_priority_against_immediate_reacquire(self):
        release = harness.acquire_browser_lock(timeout=1)
        child = (
            "import sys, time; sys.path.insert(0, r'" + str(pathlib.Path(__file__).resolve().parent) + "');"
            "import harness; r=harness.acquire_browser_lock(timeout=5); print('child acquired', flush=True);"
            "time.sleep(0.5); r(); print('child released', flush=True)"
        )
        env = dict(os.environ, FROSTHOLD_BROWSER_LOCK_PATH=str(self.lock))
        proc = subprocess.Popen([sys.executable, "-c", child], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, env=env)
        queue = harness._queue_dir(self.lock)
        deadline = time.time() + 5
        while time.time() < deadline and not list(queue.glob("*.ticket")):
            time.sleep(0.02)
        self.assertTrue(list(queue.glob("*.ticket")), "child waiter must register a queue ticket")
        release()
        with self.assertRaises(TimeoutError):
            # The parent re-acquires immediately after release, but the queued child is ahead of it.
            harness.acquire_browser_lock(timeout=0.15)
        out, err = proc.communicate(timeout=10)
        self.assertEqual(proc.returncode, 0, err)
        self.assertIn("child acquired", out)
        self.assertIn("child released", out)
        self.assertFalse(self.lock.exists())
        self.assertEqual(list(queue.glob("*.ticket")), [])

    def test_dead_waiting_ticket_is_pruned(self):
        dead = subprocess.run([sys.executable, "-c", "import os; print(os.getpid())"],
                              capture_output=True, text=True, check=True)
        dead_pid = int(dead.stdout.strip())
        queue = harness._queue_dir(self.lock)
        queue.mkdir(parents=True, exist_ok=True)
        (queue / f"{time.time_ns():020d}-{dead_pid}-deadbeef.ticket").write_text("{}", encoding="utf-8")
        release = harness.acquire_browser_lock(timeout=1)
        self.assertEqual(json.loads(self.lock.read_text(encoding="utf-8"))["pid"], os.getpid())
        release()
        self.assertEqual(list(queue.glob("*.ticket")), [])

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

    def test_queue_wait_timeout_is_distinct_from_holder_wait(self):
        self._seed_lock({"pid": os.getpid(), "token": "other", "tag": "audit", "cwd": os.getcwd(),
                         "started": time.time()})
        queue = harness._queue_dir(self.lock)
        queue.mkdir(parents=True, exist_ok=True)
        ahead = queue / f"{time.time_ns():020d}-{os.getpid()}-ahead.ticket"
        ahead.write_text("{}", encoding="utf-8")
        try:
            with self.assertRaises(TimeoutError) as cm:
                harness.acquire_browser_lock(timeout=0.2)
            self.assertEqual(cm.exception.phase, "queue")
            self.assertEqual(cm.exception.queue_position, 2)
            self.assertIn("排队等待超时", str(cm.exception))
            self.assertIn("tag audit", str(cm.exception))
        finally:
            ahead.unlink(missing_ok=True)
            harness._remove_ticket(None)

    def test_fifo_order_between_two_waiters(self):
        release = harness.acquire_browser_lock(timeout=1)
        code = (
            "import sys, time; sys.path.insert(0, r'" + str(pathlib.Path(__file__).resolve().parent) + "');"
            "import harness; r=harness.acquire_browser_lock(timeout=5); print('t=%.3f' % time.time(), flush=True);"
            "time.sleep(0.15); r()"
        )
        env = dict(os.environ, FROSTHOLD_BROWSER_LOCK_PATH=str(self.lock))
        first = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 text=True, env=env)
        queue = harness._queue_dir(self.lock)
        deadline = time.time() + 5
        while time.time() < deadline and len(list(queue.glob("*.ticket"))) < 1:
            time.sleep(0.01)
        time.sleep(0.08)
        second = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  text=True, env=env)
        deadline = time.time() + 5
        while time.time() < deadline and len(list(queue.glob("*.ticket"))) < 2:
            time.sleep(0.01)
        tickets = sorted(p.name for p in queue.glob("*.ticket"))
        self.assertEqual(len(tickets), 2, "both waiters should be queued before release")
        release()
        out1, err1 = first.communicate(timeout=10)
        out2, err2 = second.communicate(timeout=10)
        self.assertEqual(first.returncode, 0, err1)
        self.assertEqual(second.returncode, 0, err2)
        t1 = float(out1.strip().split("=")[-1])
        t2 = float(out2.strip().split("=")[-1])
        self.assertLess(t1, t2, "earlier queued waiter must acquire first")

    def test_killed_holder_lock_is_broken(self):
        code = (
            "import sys, time; sys.path.insert(0, r'" + str(pathlib.Path(__file__).resolve().parent) + "');"
            "import harness; r=harness.acquire_browser_lock(timeout=1); print('held', flush=True); time.sleep(30)"
        )
        env = dict(os.environ, FROSTHOLD_BROWSER_LOCK_PATH=str(self.lock))
        proc = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, env=env)
        try:
            line = proc.stdout.readline().strip()
            self.assertEqual(line, "held")
            self.assertTrue(self.lock.exists())
            proc.kill()
            proc.wait(timeout=5)
            release = harness.acquire_browser_lock(timeout=2)
            self.assertEqual(json.loads(self.lock.read_text(encoding="utf-8"))["pid"], os.getpid())
            release()
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)

    def test_exited_queued_waiter_leaves_no_ticket(self):
        release = harness.acquire_browser_lock(timeout=1)
        code = (
            "import sys; sys.path.insert(0, r'" + str(pathlib.Path(__file__).resolve().parent) + "');"
            "import harness\ntry: harness.acquire_browser_lock(timeout=0.4)\nexcept TimeoutError as e: print(e.phase, flush=True)"
        )
        env = dict(os.environ, FROSTHOLD_BROWSER_LOCK_PATH=str(self.lock))
        proc = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, env=env)
        out, err = proc.communicate(timeout=10)
        self.assertEqual(proc.returncode, 0, err)
        self.assertEqual(out.strip().splitlines()[-1], "holder")
        self.assertEqual(list(harness._queue_dir(self.lock).glob("*.ticket")), [])
        release()



if __name__ == "__main__":
    unittest.main(verbosity=2)