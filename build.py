# This Source Code Form is subject to the terms of the Mozilla Public License,
# v. 2.0. If a copy of the MPL was not distributed with this file, You can
# obtain one at https://mozilla.org/MPL/2.0/.
# Copyright (c) 2026 KATR Software Inc.

"""Packages power-filter/ into dist/power-filter-now-<version>.xpi."""
import json, os, zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "power-filter")
with open(os.path.join(SRC, "manifest.json"), encoding="utf-8") as f:
    version = json.load(f)["version"]
os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
out = os.path.join(ROOT, "dist", f"power-filter-now-{version}.xpi")
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for folder, _, files in os.walk(SRC):
        for name in files:
            path = os.path.join(folder, name)
            z.write(path, os.path.relpath(path, SRC))
    z.write(os.path.join(ROOT, "LICENSE"), "LICENSE")
print(out)
