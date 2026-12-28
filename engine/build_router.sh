#!/usr/bin/env bash
# Router engine 1.6 (agy-16-engine): P2P client, 2-hop outbound SOCKS5 chains,
# unified pad (pad_mode/pad_scheme/xhttp_tls_pad), XMUX, NineLives, CatTail,
# full tt:// --decode-deeplink (v1/v2, CatTunnel 0x40..0x74, P2P Home 0x3250),
# and Stage-1 idle-power timer fixes.
#
# TT_SRC=/path/to/agy-16-engine TT_BUILD_ROOT=/path/to/build engine/build_router.sh [arch...]
# Default architectures: aarch64 armv7 x86_64 (MIPS excluded for 1.6).
set -euo pipefail
B=${TT_BUILD_ROOT:-$HOME/tt-build}
SRC=${TT_SRC:-$HOME/codex-wt/agy-16-engine}
OUT=${TT_OUT:-$B/router-bin}
JOBS=${TT_JOBS:-2}
VERSION=${TT_VERSION:-1.6.0-cattunnel}
export RUSTUP_AUTO_INSTALL=0
export CONAN_HOME=${CONAN_HOME:-$HOME/codex-wt/.toolchains/conan-home-16}
export PATH="$HOME/codex-wt/.toolchains/conan/bin:$HOME/codex-wt/.toolchains/zig:$HOME/.cargo/bin:$PATH"
export ZIG_GLOBAL_CACHE_DIR=${ZIG_GLOBAL_CACHE_DIR:-$HOME/codex-wt/.toolchains/zig-cache}
export ZIG_LOCAL_CACHE_DIR=/tmp/zig-local-cache

command -v git >/dev/null || { echo 'git is required' >&2; exit 1; }
REV=$(git -C "$SRC" rev-parse HEAD)

if pgrep -ax 'cargo|cmake|ninja|gradle|GradleDaemon' >&2; then
    echo 'Another build is running; wait for it before building the router engine' >&2
    exit 1
fi
mkdir -p "$B" "$OUT" "$ZIG_LOCAL_CACHE_DIR"
mkdir "$B/router-build.lock" 2>/dev/null || { echo "Build lock exists: $B/router-build.lock" >&2; exit 1; }
CONAN_REMOTES_DISABLED=0
cleanup() {
    if [ "$CONAN_REMOTES_DISABLED" = 1 ]; then
        conan remote enable conancenter >/dev/null 2>&1 || true
    fi
    rmdir "$B/router-build.lock" 2>/dev/null || true
}
trap cleanup EXIT
if [ "${CONAN_OFFLINE:-1}" = 1 ]; then
    conan remote disable conancenter >/dev/null 2>&1 && CONAN_REMOTES_DISABLED=1 || true
fi
STRIP=$(command -v llvm-strip || command -v llvm-strip-19 || command -v strip)

if [ "$#" = 0 ]; then set -- aarch64 armv7 x86_64; fi
for A in "$@"; do
    case "$A" in aarch64|armv7|x86_64) ;; *) echo "Unsupported 1.6 router architecture: $A (supported: aarch64 armv7 x86_64)" >&2; exit 1 ;; esac
    D=$B/cmake-build-16-musl-cross-$A-relwithdebinfo
    LOG=$B/router16_$A.log
    echo "Building $A ($VERSION, rev ${REV:0:12}); log: $LOG"
    make -C "$SRC" PRESET="musl-cross-$A-relwithdebinfo" BUILD_DIR="$D" \
        SKIP_BOOTSTRAP=1 SKIP_VENV=1 NPROC="$JOBS" \
        CMAKE_ARGS="-DCONAN_HOST_PROFILE=\"zigbase;auto-cmake\" -DCONAN_ARGS=--no-remote -DTT_CLIENT_VERSION=$VERSION" \
        build_trusttunnel_client >"$LOG" 2>&1
    binary=$D/trusttunnel/trusttunnel_client
    grep -qa "$VERSION" "$binary" || { echo "$A: wrong engine version, expected $VERSION" >&2; exit 1; }
    grep -qa 'Anti-DPI mode' "$binary" || { echo "$A: missing anti-DPI support" >&2; exit 1; }
    grep -qa 'decode-deeplink' "$binary" || { echo "$A: missing --decode-deeplink support" >&2; exit 1; }
    "$STRIP" -o "$OUT/trusttunnel_client-$A" "$binary"
    { echo "revision=$REV"; echo "version=$VERSION"; echo "arch=$A"; echo "zig=$(zig version)";
      echo 'ssl=openssl/boring-2026-05-08-pad2@adguard/oss'
      sha256sum "$OUT/trusttunnel_client-$A";
    } > "$OUT/trusttunnel_client-$A.build.txt"
    ls -lh "$OUT/trusttunnel_client-$A"
done
(cd "$OUT" && sha256sum trusttunnel_client-* | grep -v '\.build\.txt$' > SHA256SUMS)
