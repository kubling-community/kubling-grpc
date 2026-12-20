from pathlib import Path
import json
import shutil
import sys
import tempfile
import unittest
from unittest import mock

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import check_release


class ReleaseVersionTests(unittest.TestCase):
    def test_release_tags_share_one_version(self):
        self.assertEqual(
            check_release.release_tags("1.3.0"),
            {
                "proto": "proto/v1.3.0",
                "go": "sdk-go/v1.3.0",
                "java": "sdk-java/v1.3.0",
                "python": "sdk-python/v1.3.0",
                "js": "sdk-js/v1.3.0",
            },
        )

    def test_version_requires_stable_semver(self):
        for invalid in ("v1.1.1", "1.1", "1.1.1-rc1", "01.1.1", ""):
            with self.subTest(version=invalid), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "VERSION").write_text(invalid, encoding="utf-8")
                with self.assertRaises(ValueError):
                    check_release.release_version(root)

    def test_current_manifests_match_version(self):
        self.assertEqual(check_release.validate_manifests(), "1.3.0")

    def test_each_tag_must_match_canonical_version(self):
        self.assertEqual(
            check_release.validate_tag("go", "sdk-go/v1.3.0"),
            "sdk-go/v1.3.0",
        )
        with self.assertRaises(ValueError):
            check_release.validate_tag("go", "sdk-go/v1.2.0")
        self.assertEqual(check_release.validate_tag("js", "sdk-js/v1.3.0"), "sdk-js/v1.3.0")

    @mock.patch("check_release.package_versions", return_value={"java": "1.3.0", "python": "1.3.0", "js": "1.2.0"})
    def test_javascript_cannot_advance_independently(self, _):
        with self.assertRaisesRegex(ValueError, "js=1.2.0"):
            check_release.validate_manifests()

    def test_javascript_lockfile_version_must_match(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in ("sdk-java/pom.xml", "sdk-python/pyproject.toml", "sdk-js/package.json", "sdk-js/package-lock.json"):
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(TOOLS.parent / relative, target)
            lockfile = root / "sdk-js/package-lock.json"
            lock = json.loads(lockfile.read_text())
            lock["packages"][""]["version"] = "0.0.0"
            lockfile.write_text(json.dumps(lock))
            with self.assertRaisesRegex(ValueError, "package-lock.json"):
                check_release.package_versions(root)

    @mock.patch("check_release.validate_manifests", return_value="1.3.0")
    @mock.patch("check_release.git", return_value="a" * 40)
    @mock.patch("check_release.tag_commit", return_value="a" * 40)
    def test_release_train_requires_all_tags_on_one_commit(self, *_):
        self.assertEqual(
            check_release.validate_release_train(),
            ("1.3.0", "a" * 40),
        )

    @mock.patch("check_release.validate_manifests", return_value="1.3.0")
    @mock.patch("check_release.git", return_value="a" * 40)
    @mock.patch("check_release.tag_commit")
    def test_release_train_rejects_missing_or_divergent_tags(self, tag_commit, *_):
        tag_commit.side_effect = ["a" * 40, "a" * 40, None, "a" * 40, "a" * 40]
        with self.assertRaisesRegex(ValueError, "Missing release tags"):
            check_release.validate_release_train()

        tag_commit.side_effect = ["a" * 40, "b" * 40, "a" * 40, "a" * 40, "a" * 40]
        with self.assertRaisesRegex(ValueError, "must resolve"):
            check_release.validate_release_train()

        tag_commit.side_effect = ["a" * 40] * 4 + [None]
        with self.assertRaisesRegex(ValueError, "Missing release tags: sdk-js/v1.3.0"):
            check_release.validate_release_train()


if __name__ == "__main__":
    unittest.main()
