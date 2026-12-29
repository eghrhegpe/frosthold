"""Unit tests for tests/audit.py scenario discovery (no browser needed).

Run: python3 tests/test_audit_scenarios.py

Covers:
  * normal discovery (s<N>_*.py -> sorted numeric entries, module loads)
  * duplicate numeric prefixes -> scan error + SystemExit at startup
  * filename prefix vs internal ``S<N>.`` label mismatch -> scan error + SystemExit
  * files without any ``S<N>.`` label (or with bare prose references like "from S23")
    are not falsely flagged
  * non-scenario files (README, notes, files without the s<N>_ prefix) are ignored
"""
import pathlib
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import audit  # noqa: E402


class ScanScenarioFilesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = pathlib.Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def _write(self, name, label=None, body=""):
        """Create a scenario file; label=None means no ``S<N>.`` check tag."""
        lines = ['"""temporary scenario."""', ""]
        if label is not None:
            # 注释里的 S<N>. 标签同样被扫描正则识别，但不会在导入时执行。
            lines.append(f'# check("S{label}.1 temporary check", True)')
        lines += ["", "def scenario(pw, url):", "    return None", body]
        path = self.dir / name
        path.write_text("\n".join(lines), encoding="utf-8")
        return path

    def test_missing_or_empty_directory_returns_no_entries(self):
        self.assertEqual(audit.scan_scenario_files(self.dir), ([], []))
        missing = self.dir / "does-not-exist"
        self.assertEqual(audit.scan_scenario_files(missing), ([], []))

    def test_normal_discovery_sorted_and_non_scenario_files_ignored(self):
        s30 = self._write("s30_alpha.py", label=30)
        s31 = self._write("s31_beta.py", label=31)
        (self.dir / "README.md").write_text("# docs", encoding="utf-8")
        (self.dir / "notes.txt").write_text("ignore me", encoding="utf-8")
        (self.dir / "s19.py").write_text("# no underscore after number", encoding="utf-8")
        (self.dir / "helper.py").write_text("def unrelated(): pass\n", encoding="utf-8")
        (self.dir / "_s32_hidden.py").write_text("def scenario(): pass\n", encoding="utf-8")

        entries, errors = audit.scan_scenario_files(self.dir)
        self.assertEqual(errors, [])
        self.assertEqual([num for num, _ in entries], [30, 31])
        self.assertEqual([p.name for _, p in entries], [s30.name, s31.name])

    def test_duplicate_number_is_reported_with_both_files(self):
        self._write("s26_yearbook_feedback.py", label=26)
        self._write("s26_food_chain_diag.py", label=26)

        entries, errors = audit.scan_scenario_files(self.dir)
        self.assertEqual([num for num, _ in entries], [26, 26])
        self.assertEqual(len(errors), 1)
        message = errors[0]
        self.assertIn("s26", message)
        self.assertIn("s26_yearbook_feedback.py", message)
        self.assertIn("s26_food_chain_diag.py", message)

        # discover_scenarios turns the scan error into a non-zero startup exit.
        with self.assertRaises(SystemExit) as cm:
            audit.discover_scenarios(self.dir, existing={})
        exit_message = str(cm.exception)
        self.assertIn("s26", exit_message)
        self.assertIn("s26_yearbook_feedback.py", exit_message)
        self.assertIn("s26_food_chain_diag.py", exit_message)

    def test_filename_label_mismatch_is_reported(self):
        self._write("s28_foo.py", label=99)

        _, errors = audit.scan_scenario_files(self.dir)
        self.assertEqual(len(errors), 1)
        self.assertIn("s28_foo.py", errors[0])
        self.assertIn("s28", errors[0])
        self.assertIn("99", errors[0])

        with self.assertRaises(SystemExit) as cm:
            audit.discover_scenarios(self.dir, existing={})
        self.assertIn("s28_foo.py", str(cm.exception))

    def test_file_without_any_dotted_label_is_not_flagged(self):
        # No S<digit>. token at all: label consistency is skipped.
        path = self.dir / "s29_nolabel.py"
        path.write_text(
            '"""A placeholder scenario with no S<N>. check tags."""\n'
            "def scenario(pw, url):\n    return None\n",
            encoding="utf-8",
        )

        entries, errors = audit.scan_scenario_files(self.dir)
        self.assertEqual([num for num, _ in entries], [29])
        self.assertEqual(errors, [])

        found = audit.discover_scenarios(self.dir, existing={})
        self.assertTrue(callable(found["s29"]))

    def test_bare_prose_reference_without_dot_is_not_a_label(self):
        # s24's docstring references "from S23" in prose (no trailing dot); it must
        # not be mistaken for an S23.x check label.
        path = self.dir / "s30_prose.py"
        path.write_text(
            '"""keeps the 6 statCards from S23, like the earlier slice."""\n'
            'check("S30.1 ok", True)\n'
            "def scenario(pw, url):\n    return None\n",
            encoding="utf-8",
        )

        _, errors = audit.scan_scenario_files(self.dir)
        self.assertEqual(errors, [])

    def test_matching_labels_loads_scenario_callable(self):
        self._write("s33_ok.py", label=33)
        found = audit.discover_scenarios(self.dir, existing={})
        self.assertIn("s33", found)
        self.assertTrue(callable(found["s33"]))

    def test_builtin_existing_name_collision_keeps_warn_skip(self):
        # External file shadowing a built-in s1..s18 keeps the old WARN-and-skip
        # behaviour (the hard failure is reserved for duplicate file prefixes).
        self._write("s19_extra.py", label=19)
        found = audit.discover_scenarios(self.dir, existing={"s19": lambda pw, url: None})
        self.assertNotIn("s19", found)

    def test_format_discovery_errors_lists_directory_and_items(self):
        text = audit.format_discovery_errors(["s26 撞号 x.py"], "/tmp/scenarios")
        self.assertIn("/tmp/scenarios", text)
        self.assertIn("s26 撞号 x.py", text)


class RealScenarioDirTests(unittest.TestCase):
    def test_shipped_scenarios_have_unique_prefixes_and_matching_labels(self):
        entries, errors = audit.scan_scenario_files(audit.SCENARIO_DIR)
        self.assertEqual(errors, [], msg="\n".join(errors))
        numbers = [num for num, _ in entries]
        self.assertEqual(numbers, sorted(numbers))
        self.assertGreaterEqual(min(numbers), 19)
        # The import-time discovery already ran (and would have SystemExited on
        # a real collision); every discovered name is a callable or a broken stub.
        for name, fn in audit.SCENARIOS.items():
            self.assertTrue(callable(fn), f"{name} is not callable")


if __name__ == "__main__":
    unittest.main(verbosity=2)
