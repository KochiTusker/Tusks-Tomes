#!/usr/bin/env python3
"""Collect third-party licence notices from what is installed in the image.

Run during the image build (docker/image/Dockerfile), with the system python3 and
only the standard library:

    python3 -I generate.py --out /tomes/licenses

It reads what is actually on disk, so the notices follow the installed
versions and the processor family (arm64 has no NVIDIA packages and the
list simply has none):

  python-whisper  the Whisper venv's site-packages (*.dist-info)
  node-app        the app's production node_modules (includes ffmpeg-static and its binary)
  node-global     npm's global packages (npm, corepack)
  runtime         the Node.js runtime licence

For each package it copies the licence files (LICENSE*, LICENCE*, COPYING*,
NOTICE*, and everything under a wheel's licenses/ folder) into
<out>/<group>/<name>-<version>/ and writes <out>/THIRD-PARTY-NOTICES.md with
one line per package: name, version, licence, path to its licence file.
"""

import argparse
import glob
import json
import os
import re
import shutil
import sys
from email.parser import Parser

MAX_FILE_BYTES = 4 * 1024 * 1024
LICENSE_NAME = re.compile(r"(licen[cs]e|copying|notice|copyright)", re.I)
SKIP_EXT = {
    ".js", ".mjs", ".cjs", ".ts", ".json", ".map", ".py", ".pyc", ".so",
    ".node", ".sh", ".html", ".css", ".c", ".h", ".cc", ".cpp", ".o", ".a",
}
EXTRA_FILES = {}
EXTRA_NOTE = {"ffmpeg-static": "wrapper and the GPL ffmpeg binary it downloaded; see NOTICE.md"}


def is_license_file(name):
    root, ext = os.path.splitext(name)
    return bool(LICENSE_NAME.search(name)) and ext.lower() not in SKIP_EXT


def safe(name):
    return re.sub(r"[^A-Za-z0-9._+-]", "_", name)


# Common non-SPDX spellings in package metadata, mapped to SPDX ids so the
# notices can link the standard licence text.
LICENSE_ALIASES = {
    "MIT License": "MIT", "Apache 2.0": "Apache-2.0", "Apache License 2.0": "Apache-2.0",
    "Apache Software License": "Apache-2.0", "Apache License, Version 2.0": "Apache-2.0",
    "ISC License": "ISC", "ISC License (ISCL)": "ISC", "Python Software Foundation License": "PSF-2.0",
}
SPDX_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.+-]*$")


def spdx_links(lic):
    """Links to the standard texts of the SPDX licences a licence string names."""
    lic = LICENSE_ALIASES.get(lic.strip(), lic.strip())
    ids = [t for t in re.split(r"[\s()/]+", lic) if t and t.upper() not in ("AND", "OR", "WITH")]
    ids = [LICENSE_ALIASES.get(t, t) for t in ids]
    ids = [t for t in ids if SPDX_ID.match(t) and t.upper() not in ("UNKNOWN", "BSD", "LICENSE", "PROPRIETARY")]
    return [f"https://spdx.org/licenses/{t}.html" for t in dict.fromkeys(ids)]


def python_project_url(meta):
    """The package's source or home page, from its metadata."""
    urls = {}
    for entry in meta.get_all("Project-URL") or []:
        label, _, url = entry.partition(",")
        urls[label.strip().lower()] = url.strip()
    for key in ("source", "source code", "repository", "code", "homepage", "home"):
        if urls.get(key, "").startswith("http"):
            return strip_userinfo(urls[key])
    home = (meta.get("Home-page") or "").strip()
    url = home if home.startswith("http") else next((u for u in urls.values() if u.startswith("http")), "")
    return strip_userinfo(url)


def node_project_url(pkg):
    """The package's repository or home page, from its package.json."""
    repo = pkg.get("repository")
    url = repo.get("url", "") if isinstance(repo, dict) else (repo or "")
    url = url.strip()
    if url.startswith("github:"):
        url = "https://github.com/" + url[len("github:"):]
    elif re.match(r"^[\w.-]+/[\w.-]+$", url):
        url = "https://github.com/" + url
    url = re.sub(r"^git\+", "", url)
    url = re.sub(r"^(git|ssh)://(git@)?", "https://", url)
    url = re.sub(r"^git@github\.com:", "https://github.com/", url)
    url = re.sub(r"\.git(#.*)?$", "", url)
    if not url.startswith("http"):
        url = str(pkg.get("homepage") or "").strip()
    return strip_userinfo(url) if url.startswith("http") else ""


def strip_userinfo(url):
    """Drop a `user@` (or `user:password@`) part from a URL."""
    return re.sub(r"^(https?://)[^/@]+@", r"\1", url)


def collect_python(site):
    """Yield package dicts for every *.dist-info in a site-packages folder."""
    for info in sorted(glob.glob(os.path.join(site, "*.dist-info"))):
        meta_path = os.path.join(info, "METADATA")
        if not os.path.isfile(meta_path):
            continue
        with open(meta_path, encoding="utf-8", errors="replace") as fh:
            meta = Parser().parsestr(fh.read(), headersonly=True)
        name = meta.get("Name") or os.path.basename(info).split("-")[0]
        version = meta.get("Version") or "?"
        lic = (meta.get("License-Expression") or "").strip()
        if not lic:
            raw = (meta.get("License") or "").strip()
            if raw and raw.upper() != "UNKNOWN" and "\n" not in raw and len(raw) <= 80:
                lic = raw
        if not lic:
            classes = [c.split("::")[-1].strip() for c in meta.get_all("Classifier") or []
                       if c.startswith("License ::")]
            classes = [c for c in classes if c != "OSI Approved"]
            lic = " / ".join(classes)
        files = []
        for dirpath, _dirs, names in os.walk(info):
            under_licenses = os.path.relpath(dirpath, info).split(os.sep)[0] in ("licenses", "license_files")
            for n in names:
                if n in ("METADATA", "RECORD", "WHEEL", "INSTALLER", "REQUESTED",
                         "entry_points.txt", "top_level.txt", "direct_url.json"):
                    continue
                if under_licenses or is_license_file(n):
                    files.append((os.path.join(dirpath, n), os.path.relpath(os.path.join(dirpath, n), info)))
        if not files:
            # Some wheels keep the licence next to the code, not in dist-info.
            top = os.path.join(info, "top_level.txt")
            if os.path.isfile(top):
                with open(top, encoding="utf-8", errors="replace") as fh:
                    tops = [t.strip() for t in fh if t.strip()]
                for t in tops:
                    tdir = os.path.join(site, t)
                    if os.path.isdir(tdir) and not os.path.islink(tdir):
                        for n in sorted(os.listdir(tdir)):
                            fp = os.path.join(tdir, n)
                            if os.path.isfile(fp) and is_license_file(n):
                                files.append((fp, os.path.join(t, n)))
        yield {"name": name, "version": version, "license": lic, "files": files, "origin": info,
               "url": python_project_url(meta)}


def read_json(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def node_license(pkg):
    lic = pkg.get("license")
    if isinstance(lic, dict):
        lic = lic.get("type")
    if not lic and isinstance(pkg.get("licenses"), list):
        lic = " OR ".join(str(x.get("type", x)) if isinstance(x, dict) else str(x) for x in pkg["licenses"])
    return str(lic).strip() if lic else ""


def collect_node(modules_dir, seen):
    """Walk a node_modules folder and the node_modules nested in each package."""
    try:
        entries = sorted(os.listdir(modules_dir))
    except OSError:
        return
    for entry in entries:
        if entry.startswith("."):
            continue
        path = os.path.join(modules_dir, entry)
        if os.path.islink(path) or not os.path.isdir(path):
            continue
        candidates = []
        if entry.startswith("@"):
            for sub in sorted(os.listdir(path)):
                sp = os.path.join(path, sub)
                if os.path.isdir(sp) and not os.path.islink(sp):
                    candidates.append(sp)
        else:
            candidates.append(path)
        for pdir in candidates:
            pkg = read_json(os.path.join(pdir, "package.json"))
            if pkg and pkg.get("name"):
                key = (pkg["name"], pkg.get("version", "?"))
                if key not in seen:
                    seen.add(key)
                    wanted = list(EXTRA_FILES.get(pkg["name"], []))
                    files = []
                    for n in sorted(os.listdir(pdir)):
                        fp = os.path.join(pdir, n)
                        if os.path.isfile(fp) and not os.path.islink(fp) and (is_license_file(n) or n in wanted):
                            files.append((fp, n))
                    yield {"name": pkg["name"], "version": pkg.get("version", "?"),
                           "license": node_license(pkg), "files": files, "origin": pdir,
                           "url": node_project_url(pkg)}
            yield from collect_node(os.path.join(pdir, "node_modules"), seen)


def collect_debian(status_path):
    """Installed Debian packages from dpkg's status file (not copied: Debian
    keeps each package's copyright file in /usr/share/doc/<package>/)."""
    try:
        with open(status_path, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        return []
    pkgs = []
    for stanza in text.split("\n\n"):
        fields = {}
        key = None
        for line in stanza.split("\n"):
            if line[:1] in (" ", "\t"):
                continue
            if ":" in line:
                key, _, val = line.partition(":")
                fields[key] = val.strip()
        if fields.get("Status", "").split(" ")[-1:] != ["installed"] or "Package" not in fields:
            continue
        name = fields["Package"]
        version = fields.get("Version", "?")
        src = fields.get("Source", "")
        src_name, src_ver = name, version
        if src:
            m = re.match(r"^(\S+)(?:\s+\(([^)]+)\))?$", src)
            if m:
                src_name = m.group(1)
                src_ver = m.group(2) or version
        doc = f"/usr/share/doc/{name}/copyright"
        pkgs.append({"name": name, "version": version, "source": src_name,
                     "source_version": src_ver, "doc": doc, "has_doc": os.path.exists(doc)})
    return sorted(pkgs, key=lambda p: p["name"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--whisper-site", default="/tomes/whisper-site")
    ap.add_argument("--app", default="/tomes/Tusks-Tomes")
    ap.add_argument("--node-global", default="/usr/local/lib/node_modules")
    ap.add_argument("--node-license", default="/usr/local/LICENSE")
    ap.add_argument("--dpkg-status", default="/var/lib/dpkg/status")
    args = ap.parse_args()

    out = args.out
    groups = [
        ("python-whisper", "Whisper venv (Python)", collect_python(args.whisper_site)),
        ("node-app", "App production node_modules (Node)",
         collect_node(os.path.join(args.app, "node_modules"), set())),
        ("node-global", "Global npm packages (Node)", collect_node(args.node_global, set())),
    ]

    for sub in [g[0] for g in groups] + ["runtime"]:
        shutil.rmtree(os.path.join(out, sub), ignore_errors=True)
    os.makedirs(out, exist_ok=True)

    sections = []
    unknown, nofile, skipped = [], [], []
    total = 0
    families = {}
    for gid, title, packages in groups:
        rows = []
        seen_dirs = set()
        for pkg in sorted(packages, key=lambda p: (p["name"].lower(), p["version"])):
            dirname = safe(pkg["name"]) + "-" + safe(pkg["version"])
            if (gid, dirname) in seen_dirs:
                dirname += "-" + str(len(seen_dirs))
            seen_dirs.add((gid, dirname))
            copied = []
            for src, rel in pkg["files"]:
                try:
                    if os.path.getsize(src) > MAX_FILE_BYTES:
                        skipped.append(f"{gid}/{dirname}/{rel}")
                        continue
                    dest = os.path.join(out, gid, dirname, rel)
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    shutil.copyfile(src, dest)
                    copied.append(f"{gid}/{dirname}/{rel.replace(os.sep, '/')}")
                except OSError:
                    skipped.append(f"{gid}/{dirname}/{rel}")
            lic = pkg["license"] or "UNKNOWN"
            generic = "/usr/share/common-licenses/Apache-2.0"
            if not copied and lic.startswith("Apache-2.0") and os.path.isfile(generic):
                # The package ships no text of its own; the standard Apache
                # 2.0 text from the Debian base is the licence it names.
                dest = os.path.join(out, gid, dirname, "Apache-2.0.txt")
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                shutil.copyfile(generic, dest)
                copied.append(f"{gid}/{dirname}/Apache-2.0.txt")
                pkg["generic"] = True
            url = pkg.get("url", "")
            texts = spdx_links(lic)
            if lic == "UNKNOWN":
                unknown.append(f"{pkg['name']} {pkg['version']} ({gid})"
                               + (f": project {url}" if url else ""))
            if not copied:
                links = [f"licence text {t}" for t in texts] + ([f"project {url}"] if url else [])
                nofile.append(f"{pkg['name']} {pkg['version']} ({gid}), {lic}"
                              + (": " + "; ".join(links) if links else ": no link found"))
            families[lic] = families.get(lic, 0) + 1
            where = ", ".join(f"`{c}`" for c in copied[:3])
            if len(copied) > 3:
                where += f" (+{len(copied) - 3} more in the same folder)"
            if not copied:
                where = "(no licence file shipped with the package; licence text: "
                where += (", ".join(texts) if texts else "see the project page") + ")"
            note = EXTRA_NOTE.get(pkg["name"])
            if pkg.get("generic"):
                note = "standard licence text; the package ships none of its own"
            lic_cell = lic.replace("|", "/").replace("\n", " ")
            rows.append(f"- {pkg['name']} {pkg['version']} | {lic_cell} | {where}"
                        + (f" | {note}" if note else ""))
            total += 1
        sections.append((title, gid, rows))

    # Node.js itself and the app's own licence.
    runtime_rows = []
    if os.path.isfile(args.node_license):
        os.makedirs(os.path.join(out, "runtime"), exist_ok=True)
        shutil.copyfile(args.node_license, os.path.join(out, "runtime", "NODE-LICENSE"))
        runtime_rows.append("- Node.js runtime | MIT and bundled third-party licences | `runtime/NODE-LICENSE`")
        total += 1
    sections.append(("Runtime", "runtime", runtime_rows))

    # Debian packages (the base system, Python and git).
    deb_rows, deb_missing = [], []
    debs = collect_debian(args.dpkg_status)
    for d in debs:
        if d["has_doc"]:
            where = f"`{d['doc']}`"
        else:
            where = "(no copyright file found in the image)"
            deb_missing.append(f"{d['name']} {d['version']}")
        src = f"source package {d['source']} {d['source_version']}"
        deb_rows.append(f"- {d['name']} {d['version']} | Debian package, see its copyright file | {where} | {src}")
    if debs:
        families["Debian package, see its copyright file"] = len(debs)
        total += len(debs)
    sections.append(("Debian packages (installed in the image, paths are inside the image)", "debian", deb_rows))

    lines = [
        "# Third-party notices",
        "",
        "Generated while the image was built, from the packages actually installed in it.",
        "Each line reads: name version | licence | path of the copied licence text",
        "(paths are relative to this folder). Read `NOTICE.md` in this folder first.",
        "",
        f"Packages listed: {total}",
        "",
        "## Licence summary",
        "",
    ]
    for lic, n in sorted(families.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append(f"- {lic}: {n}")
    lines += ["", "## Needs attention", ""]
    lines.append("Licence not declared in the package metadata: " + ("" if unknown else "none"))
    lines += [f"- {u}" for u in sorted(unknown, key=str.lower)]
    lines.append("")
    lines.append("No licence file shipped with the package (each still declares its licence; "
                 "the standard text and the project are linked): " + ("" if nofile else "none"))
    lines += [f"- {n}" for n in sorted(nofile, key=str.lower)]
    if deb_missing:
        lines += ["", "Debian packages with no copyright file in the image: " + "; ".join(deb_missing)]
    if skipped:
        lines += ["", "Licence files over the size cap, not copied: " + "; ".join(sorted(skipped))]
    for title, gid, rows in sections:
        lines += ["", f"## {title}", "", f"{len(rows)} package(s).", ""]
        lines += rows
    lines.append("")
    with open(os.path.join(out, "THIRD-PARTY-NOTICES.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    print(f"licences: {total} packages, {len(unknown)} undeclared, {len(nofile)} without a licence file")
    return 0


if __name__ == "__main__":
    sys.exit(main())
