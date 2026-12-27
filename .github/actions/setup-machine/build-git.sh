#!/usr/bin/env bash
# Builds the oldest git that the Factory supports, beside the one of the PATH. The key of its cache is
# the hash of this file: another version, SHA-256 or option builds it again.
set -euo pipefail

version=2.31.8
# From https://www.kernel.org/pub/software/scm/git/sha256sums.asc, signed by the key
# B8868C80BA62A1FFFAF5FDA9632D3A06589DA6B1.
sha256=c7a0c77fa63de669494b10a6b2a7f85d1e9ba69add501c89e035a36ded14d1d5

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
archive="$folder/git.tar.xz"

curl -fsSL --retry 3 -o "$archive" \
  "https://www.kernel.org/pub/software/scm/git/git-$version.tar.xz"
echo "$sha256  $archive" | sha256sum --check
tar -xJf "$archive" -C "$folder"

make -s -C "$folder/git-$version" -j "$(nproc)" prefix="/opt/git-$version" \
  NO_CURL=1 NO_OPENSSL=1 NO_EXPAT=1 NO_PERL=1 NO_PYTHON=1 NO_TCLTK=1 NO_GETTEXT=1 install
