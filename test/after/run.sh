#!/bin/sh
# After image, new method (ped-1226-generador-imagenes-dom-rerender-preview). PRUEBA=1: no API, nothing deployed, nothing sent.
# Needs: macOS jsc (built in), python3 with playwright + numpy + pillow. Run from the repo root: sh test/after/run.sh
set -e
export PRUEBA=1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
$JSC -m test/after/capture.jsc.mjs | grep -v '^PAYLOADS' | tail -1
python3 test/after/browser_after.py 2>/dev/null | tail -1
python3 test/after/report_page.py 2>/dev/null | tail -1
