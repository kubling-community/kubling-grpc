#!/usr/bin/env python3
"""Inspect the distributable files, not just the compiler output directories."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import tarfile
from urllib.error import HTTPError
from urllib.request import urlopen
import zipfile

from check_release import release_version

ROOT = Path(__file__).resolve().parents[1]


def require_members(actual, required):
    missing = set(required) - set(actual)
    if missing:
        raise ValueError(f"Missing package members: {sorted(missing)}")
    if any(".local-notes" in name or "__pycache__" in name for name in actual):
        raise ValueError("Local notes or bytecode caches leaked into a distribution")


def java():
    version = release_version()
    jars = list((ROOT / "sdk-java/target").glob("*.jar"))
    binaries = [p for p in jars if not p.name.endswith(("-sources.jar", "-javadoc.jar"))]
    if len(binaries) != 1:
        raise ValueError("Expected exactly one Java binary JAR; run clean verify")
    binary = binaries[0]
    if binary.name != f"kubling-grpc-{version}.jar":
        raise ValueError(f"Java artifact does not match VERSION {version}: {binary.name}")
    package = "com/kubling/transport/grpc/"
    with zipfile.ZipFile(binary) as archive:
        require_members(archive.namelist(), [package + name + ".class" for name in
                        ("Features", "ExecuteRequest", "ExecutionEnd", "KublingError", "KublingWarning", "WarningContext", "WarningRole", "QueryServiceGrpc", "LobServiceGrpc")]
                        + ["META-INF/LICENSE", "META-INF/proto/kubling/v1/command.proto", "META-INF/proto/kubling/v1/warning.proto", "META-INF/kubling/features.json"])
        for name in archive.namelist():
            if name.endswith(".class") and int.from_bytes(archive.read(name)[6:8], "big") != 65:
                raise ValueError("The Java artifact must contain Java 21 bytecode")
    with zipfile.ZipFile(binary.with_name(binary.stem + "-sources.jar")) as archive:
        require_members(archive.namelist(), [package + "Features.java", package + "ExecuteRequest.java", package + "KublingWarning.java", package + "WarningRole.java"])
    with zipfile.ZipFile(binary.with_name(binary.stem + "-javadoc.jar")) as archive:
        require_members(archive.namelist(), ["index.html", package + "ExecuteRequest.html", package + "KublingWarning.html", package + "WarningRole.html"])


def python():
    version = release_version()
    dist = ROOT / "sdk-python/dist"
    wheels, sources = list(dist.glob("*.whl")), list(dist.glob("*.tar.gz"))
    if len(wheels) != 1 or len(sources) != 1:
        raise ValueError("Expected one wheel and one sdist; clear stale dist artifacts")
    prefix = f"kubling_grpc-{version}"
    if not wheels[0].name.startswith(prefix + "-") or sources[0].name != prefix + ".tar.gz":
        raise ValueError(f"Python artifacts do not match VERSION {version}")
    required = [
        "kubling/features.py", "kubling/features.json",
        "kubling/proto/kubling/v1/command.proto", "kubling/proto/kubling/v1/warning.proto",
    ]
    required += [f"kubling/v1/{name}_pb2.py" for name in
                 ("command", "value", "capability", "transaction", "error", "lob", "warning")]
    required += [f"kubling/v1/{name}_pb2_grpc.py" for name in ("command", "lob")]
    with zipfile.ZipFile(wheels[0]) as archive:
        names = archive.namelist()
        require_members(names, required)
        if not any(name.endswith(".dist-info/licenses/LICENSE") for name in names):
            raise ValueError("Wheel license missing")
        metadata = [name for name in names if name.endswith(".dist-info/METADATA")]
        if len(metadata) != 1 or f"\nVersion: {version}\n" not in archive.read(metadata[0]).decode():
            raise ValueError("Wheel metadata version does not match VERSION")
    with tarfile.open(sources[0]) as archive:
        members = archive.getnames()
        if not members or any(name != prefix and not name.startswith(prefix + "/") for name in members):
            raise ValueError("Source distribution root does not match VERSION")
        names = [name.partition("/")[2] for name in members]
        require_members(names, ["generated/" + name for name in required]
                        + ["LICENSE", "pyproject.toml", "_build_backend.py"])


def javascript():
    version = release_version()
    archives = list((ROOT / "sdk-js/artifacts").glob("*.tgz"))
    if len(archives) != 1 or archives[0].name != f"kubling-grpc-{version}.tgz":
        raise ValueError(f"Expected exactly one Node.js tarball for VERSION {version}")
    with tarfile.open(archives[0]) as archive:
        names = archive.getnames()
        required = ["package/package.json", "package/README.md", "package/LICENSE",
                    "package/features.json", "package/dist/esm/package.json"]
        modules = ("command", "value", "capability", "transaction", "error", "lob", "warning")
        for variant in ("cjs", "esm"):
            required += [f"package/dist/{variant}/index{suffix}" for suffix in (".js", ".d.ts")]
            required += [f"package/dist/{variant}/generated/features{suffix}" for suffix in (".js", ".d.ts")]
            required += [f"package/dist/{variant}/generated/kubling/v1/{name}{suffix}"
                         for name in modules for suffix in (".js", ".d.ts")]
        required += [f"package/proto/kubling/v1/{name}.proto" for name in modules]
        require_members(names, required)
        forbidden = ("package/src/", "package/tools/", "package/tests/", "package/node_modules/", "package/.npmrc")
        if any(not name.startswith("package/") or name.startswith(forbidden) for name in names):
            raise ValueError("Unexpected source, tooling, credentials or dependencies in npm tarball")
        if any(not member.isfile() for member in archive.getmembers()):
            raise ValueError("npm tarball must contain regular files only")
        manifest = json.load(archive.extractfile("package/package.json"))
        if manifest["name"] != "@kubling/grpc" or manifest["version"] != version:
            raise ValueError("Node.js package name or version does not match the release")
        if json.load(archive.extractfile("package/dist/esm/package.json")) != {"type": "module"}:
            raise ValueError("ESM entry point is not declared as a module")
        for source in (ROOT / "proto").rglob("*.proto"):
            member = "package/proto/" + source.relative_to(ROOT / "proto").as_posix()
            if archive.extractfile(member).read() != source.read_bytes():
                raise ValueError(f"Distributed proto drift: {member}")
        if archive.extractfile("package/features.json").read() != (ROOT / "protocol/features.json").read_bytes():
            raise ValueError("Distributed Node.js feature registry drift")
        if archive.extractfile("package/LICENSE").read() != (ROOT / "LICENSE").read_bytes():
            raise ValueError("Node.js package license does not match the repository")
    return archives[0]


def verify_javascript_publication(archive, metadata, version):
    if not isinstance(metadata, dict) or metadata.get("name") != "@kubling/grpc" or metadata.get("version") != version:
        raise ValueError("Published npm package name or version does not match the release")
    dist = metadata.get("dist")
    integrity = dist.get("integrity") if isinstance(dist, dict) else None
    expected = "sha512-" + base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode("ascii")
    if not isinstance(integrity, str) or expected not in integrity.split():
        raise ValueError("Published npm tarball differs from the tested distribution; never replace the published version")


def javascript_published():
    archive = javascript()
    version = release_version()
    url = f"https://registry.npmjs.org/@kubling%2fgrpc/{version}"
    try:
        with urlopen(url, timeout=30) as response:
            metadata = json.load(response)
    except HTTPError as error:
        if error.code == 404:
            raise ValueError(f"npm {version} is not published; complete the approved interactive publication first") from error
        raise
    verify_javascript_publication(archive, metadata, version)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("language", choices=("java", "python", "js", "js-published"))
    args = parser.parse_args()
    {"java": java, "python": python, "js": javascript, "js-published": javascript_published}[args.language]()
    if args.language == "js-published":
        print("Verified first npm publication is identical to the tested distribution")
    else:
        print(f"Validated {args.language} distribution contents")
