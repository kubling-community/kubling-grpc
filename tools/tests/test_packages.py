import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
from urllib.error import HTTPError, URLError

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import check_packages


class NpmFirstPublicationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.archive = Path(directory.name) / "kubling-grpc-1.3.0.tgz"
        self.archive.write_bytes(b"the exact tested npm distribution")
        self.metadata = {
            "name": "@kubling/grpc",
            "version": "1.3.0",
            "dist": {
                "integrity": "sha512-" + base64.b64encode(
                    hashlib.sha512(self.archive.read_bytes()).digest()
                ).decode("ascii")
            },
        }

    def test_existing_version_is_accepted_only_for_the_identical_tarball(self):
        check_packages.verify_javascript_publication(self.archive, self.metadata, "1.3.0")
        self.archive.write_bytes(b"a different distribution with the same version")
        with self.assertRaisesRegex(ValueError, "differs from the tested distribution"):
            check_packages.verify_javascript_publication(self.archive, self.metadata, "1.3.0")

    def test_another_package_or_version_cannot_complete_the_train(self):
        for field, value in (("name", "@another/grpc"), ("version", "1.2.0")):
            with self.subTest(field=field):
                metadata = dict(self.metadata, **{field: value})
                with self.assertRaisesRegex(ValueError, "name or version"):
                    check_packages.verify_javascript_publication(self.archive, metadata, "1.3.0")

    def test_missing_or_unverifiable_registry_integrity_is_rejected(self):
        for dist in (None, {}, {"integrity": None}, {"integrity": ""}, {"integrity": "sha1-only"}):
            with self.subTest(dist=dist):
                metadata = dict(self.metadata, dist=dist)
                with self.assertRaisesRegex(ValueError, "differs from the tested distribution"):
                    check_packages.verify_javascript_publication(self.archive, metadata, "1.3.0")

    def test_registry_lookup_uses_the_canonical_name_and_release_version(self):
        response = io.BytesIO(json.dumps(self.metadata).encode())
        with mock.patch.object(check_packages, "javascript", return_value=self.archive) as inspect_archive, \
                mock.patch.object(check_packages, "release_version", return_value="1.3.0"), \
                mock.patch.object(check_packages, "urlopen", return_value=response) as urlopen:
            check_packages.javascript_published()
        inspect_archive.assert_called_once_with()
        urlopen.assert_called_once_with("https://registry.npmjs.org/@kubling%2fgrpc/1.3.0", timeout=30)

    def test_unpublished_version_requires_the_interactive_publication(self):
        error = HTTPError("https://registry.npmjs.org/", 404, "Not Found", {}, None)
        with mock.patch.object(check_packages, "javascript", return_value=self.archive), \
                mock.patch.object(check_packages, "release_version", return_value="1.3.0"), \
                mock.patch.object(check_packages, "urlopen", side_effect=error):
            with self.assertRaisesRegex(ValueError, "approved interactive publication first"):
                check_packages.javascript_published()

    def test_registry_outage_does_not_count_as_a_missing_or_published_version(self):
        errors = (
            HTTPError("https://registry.npmjs.org/", 503, "Unavailable", {}, None),
            URLError("registry unavailable"),
        )
        for error in errors:
            with self.subTest(error=type(error).__name__), \
                    mock.patch.object(check_packages, "javascript", return_value=self.archive), \
                    mock.patch.object(check_packages, "release_version", return_value="1.3.0"), \
                    mock.patch.object(check_packages, "urlopen", side_effect=error):
                with self.assertRaises(type(error)):
                    check_packages.javascript_published()


if __name__ == "__main__":
    unittest.main()
