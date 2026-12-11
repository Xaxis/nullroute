#!/bin/sh
# Rebuild the website's self-hosted fonts from the foundries' own releases.
#
#   tools/gen-web-fonts.sh <empty scratch directory>
#
# Needs network access, curl, unzip, sha256sum (or shasum) and uv. It is a
# record of where every font file under apps/web/public/fonts came from, not
# part of any check: the files are committed, and nothing in `make` runs this.
# Run it on the same pins and the outputs are what SOURCES.md lists.
#
# WHY THESE CUTS. The site is set in one family, IBM Plex, which ships its own
# Latin-1 split files; they are copied as released. (Source Serif 4 set the
# headings until the site's redesign in December 2026 and is no longer used.)
#
# The device draws hashes in DejaVu Sans Mono, and the site uses the same face
# for hashes so the glyphs a reader compares on the page are the glyphs the
# panel shows. It is cut to the characters a hash display needs.
#
# Licences: IBM Plex is under the SIL Open Font License
# 1.1, copied beside the files. DejaVu is under the Bitstream Vera licence with
# DejaVu's changes in the public domain, also copied.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/.." && pwd)
OUT="$ROOT/apps/web/public/fonts"
WORK=${1:?usage: gen-web-fonts.sh <empty scratch directory>}
mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd)
if [ -n "$(ls -A "$WORK")" ]; then
  echo "gen-web-fonts.sh: $WORK is not empty" >&2
  exit 1
fi

GH=https://github.com
SANS_URL="$GH/IBM/plex/releases/download/%40ibm%2Fplex-sans%401.1.0/ibm-plex-sans.zip"
SANS_SHA=fb365d910566e6d199cc2c15579a7dd9a267128e18431a394ed81f1970c69200
MONO_URL="$GH/IBM/plex/releases/download/%40ibm%2Fplex-mono%402.5.0/ibm-plex-mono.zip"
MONO_SHA=6d23f01257663d8cc49a0d64c22ced630b79e0e2a0ac08a0da86e9a38bbc481c
DEJAVU_URL="$GH/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.zip"
DEJAVU_SHA=7576310b219e04159d35ff61dd4a4ec4cdba4f35c00e002a136f00e96a908b0a
FONTTOOLS=4.66.1

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
fetch() {
  curl -fsSL -o "$WORK/$2" "$1"
  echo "$3  $WORK/$2" | (cd / && if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi)
  (cd "$WORK" && mkdir -p "${2%.zip}" && cd "${2%.zip}" && unzip -q "../$2")
}

fetch "$SANS_URL" sans.zip "$SANS_SHA"
fetch "$MONO_URL" mono.zip "$MONO_SHA"
fetch "$DEJAVU_URL" dejavu.zip "$DEJAVU_SHA"

# A hash display: hex digits, the ellipsis that elides the middle, separators.
HEX='U+0020,U+002D,U+002E,U+0030-0039,U+003A,U+0041-0046,U+0061-0066,U+2026'

subset() {
  uvx --quiet --from "fonttools[woff]==$FONTTOOLS" pyftsubset "$1" \
    --unicodes="$2" --layout-features='*' --flavor=woff2 --output-file="$3"
}

mkdir -p "$OUT"
cp "$WORK/sans/ibm-plex-sans/fonts/split/woff2/IBMPlexSans-Regular-Latin1.woff2" "$OUT/"
cp "$WORK/sans/ibm-plex-sans/fonts/split/woff2/IBMPlexSans-SemiBold-Latin1.woff2" "$OUT/"
cp "$WORK/mono/ibm-plex-mono/fonts/split/woff2/IBMPlexMono-Regular-Latin1.woff2" "$OUT/"
cp "$WORK/mono/ibm-plex-mono/fonts/split/woff2/IBMPlexMono-Medium-Latin1.woff2" "$OUT/"
subset "$WORK/dejavu/dejavu-fonts-ttf-2.37/ttf/DejaVuSansMono.ttf" "$HEX" "$OUT/DejaVuSansMono-Hex.woff2"

cp "$WORK/sans/ibm-plex-sans/LICENSE.txt" "$OUT/LICENSE-IBMPlex.txt"
cp "$WORK/dejavu/dejavu-fonts-ttf-2.37/LICENSE" "$OUT/LICENSE-DejaVu.txt"

(cd "$OUT" && for f in *.woff2; do sha "$f"; done)
