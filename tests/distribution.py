"""Verify the local Windows build without installing it or changing any user settings."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from translation_worker import verify as verify_worker

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text("utf8"))
RELEASE = ROOT / "release"
NAME = f"EZ-Subtitle-{CONFIG['version']}"
EXE = CONFIG["productName"] + ".exe"
CLI = "ez-subtitle-cli.exe"
INSTALLER = RELEASE / (NAME + "-x64-setup.exe")
PORTABLE = RELEASE / (NAME + "-Windows-x64")
ARCHIVE = RELEASE / (PORTABLE.name + ".zip")


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as src:
        while part := src.read(1024 * 1024):
            hasher.update(part)
    return hasher.hexdigest()


def verify_manifest():
    lines = (RELEASE / "SHA256SUMS.txt").read_text("ascii").splitlines()
    expected = {p.relative_to(RELEASE).as_posix() for p in (INSTALLER, ARCHIVE, PORTABLE / EXE, PORTABLE / CLI)}
    assert len(lines) == len(expected)
    for line in lines:
        checksum, name = line.split("  ", 1)
        expected.remove(name)
        assert digest(RELEASE / name) == checksum, name
    print("PASS release checksums", flush=True)


def unpack_archive(work):
    # Only accept the packaged files, even if the portable directory also
    # contains user files saved there after it was built.
    runtime = ROOT / "src-tauri" / "runtime"
    sources = {
        p.relative_to(runtime).as_posix(): p
        for p in runtime.rglob("*")
        if p.is_file() and p.suffix.lower() in (".exe", ".dll", ".md", ".txt")
    }
    assert "translation/ez-translate-worker.exe" in sources
    assert "speech/ez-speech-worker.exe" in sources
    assert "speech/vulkan/ggml-vulkan.dll" in sources
    assert "nlohmann-json-LICENSE.txt" in sources
    assert digest(sources["EZ-Subtitle-LICENSE.txt"]) == digest(ROOT / "LICENSE")
    assert not any("server" in name or "rpc" in name for name in sources)
    entries = {f"runtime/{name}": path for name, path in sources.items()}
    entries[EXE] = PORTABLE / EXE
    entries[CLI] = PORTABLE / CLI
    entries["README.txt"] = ROOT / "docs" / "WINDOWS.txt"
    with zipfile.ZipFile(ARCHIVE) as archive:
        assert sorted(archive.namelist()) == sorted(f"{PORTABLE.name}/{name}" for name in entries)
        archive.extractall(work)
    for name, source in entries.items():
        assert digest(work / PORTABLE.name / name) == digest(source) == digest(PORTABLE / name), name
    print(f"PASS portable extraction to a Unicode path, {len(entries)} files", flush=True)
    return work / PORTABLE.name / EXE


def verify_cli(folder, work):
    env = os.environ.copy()
    for key in ("EZ_RUNTIME_DIR", "EZ_MODEL_DIR", "EZ_TEMP_DIR"):
        env.pop(key, None)
    env["EZ_SUBTITLE_DATA_DIR"] = str(work / "cli data")
    home = work / f"Agent home {folder.name}"
    env["CODEX_HOME"] = str(home)
    installed = subprocess.run(
        [folder / CLI, "install-skill"],
        cwd=work, env=env, capture_output=True, check=True, timeout=30,
    )
    skill = home / "skills" / "ez-subtitle"
    reply = json.loads(installed.stdout)
    assert reply["ok"] and reply["data"]["changed"] and not installed.stderr
    assert Path(reply["data"]["directory"]).samefile(skill)
    for name in ("SKILL.md", "agents/openai.yaml"):
        assert digest(skill / name) == digest(ROOT / "skills" / "ez-subtitle" / name)
    program = Path((skill / "cli-path.txt").read_text("utf8").strip())
    assert program.is_absolute() and program.samefile(folder / CLI)
    probe = subprocess.run(
        [program, "probe", ROOT / "assets" / "color.mp4"],
        cwd=work, env=env, capture_output=True, check=True, timeout=60,
    )
    result = json.loads(probe.stdout)
    assert result["ok"] and result["data"]["tracks"] and not probe.stderr
    print("PASS bundled Skill, CLI binding and local probe", flush=True)


def verify_installer(extractor, work, exe):
    folder = work / "installer"
    subprocess.run(
        [extractor, "x", INSTALLER, f"-o{folder}", "ez-subtitle.exe", CLI,
         r"runtime\*", r"$PLUGINSDIR\cli-path.ps1"],
        check=True,
        stdout=subprocess.PIPE,
        timeout=120,
    )

    def contents(runtime):
        return {f.relative_to(runtime) for f in runtime.rglob("*") if f.is_file()}

    packaged = contents(folder / "runtime")
    tested = contents(exe.parent / "runtime")
    extra = packaged - tested
    # prepare-runtime.ps1 also leaves one version marker in the NSIS resource tree.
    assert len(extra) == 1
    stamp = extra.pop()
    assert stamp.name.startswith("ffmpeg-") and (folder / "runtime" / stamp).read_text("ascii").startswith(
        stamp.name + "-"
    )
    assert digest(folder / "runtime" / stamp) == digest(ROOT / "src-tauri" / "runtime" / stamp)
    for name in tested:
        assert digest(folder / "runtime" / name) == digest(exe.parent / "runtime" / name), name
    # Tauri patches the packaging type on its copy of the binary for NSIS.
    binary = exe.read_bytes()
    tag = b"__TAURI_BUNDLE_TYPE_VAR_"
    assert binary.count(tag + b"UNK") == 1
    assert (folder / "ez-subtitle.exe").read_bytes() == binary.replace(tag + b"UNK", tag + b"NSS")
    assert digest(folder / CLI) == digest(exe.parent / CLI)
    assert digest(folder / "$PLUGINSDIR" / "cli-path.ps1") == digest(ROOT / "src-tauri" / "nsis" / "cli-path.ps1")
    verify_cli(folder, work)
    print(f"PASS NSIS program, {len(tested)} runtime files and version marker", flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--desktop", action="store_true", help="Run the WebView2 integration test from the ZIP"
    )
    parser.add_argument("--seven-zip", type=Path, help="Optional path to 7z.exe with NSIS support")
    args = parser.parse_args()
    verify_manifest()
    output = ROOT / "output" / "playwright"
    output.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="ez-打包测试 路径-", dir=output) as tmp:
        work = Path(tmp)
        exe = unpack_archive(work)
        verify_cli(exe.parent, work)
        verify_worker(exe.parent / "runtime" / "translation" / "ez-translate-worker.exe")
        if args.seven_zip:
            verify_installer(args.seven_zip.resolve(strict=True), work, exe)
        if args.desktop:
            for script in ("desktop_retry.py", "desktop_smoke.py", "desktop_batch.py", "desktop_translation.py"):
                subprocess.run([sys.executable, ROOT / "tests" / script, "--exe", exe], check=True, cwd=ROOT)
