#!/bin/sh
# Build the Rust/WASM core and assemble the deployable site in dist/.
# Works locally (if rustup is installed) and on Vercel's build containers.
set -e

if ! command -v rustup >/dev/null 2>&1; then
  echo "Installing rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/rustup-init.sh
  sh /tmp/rustup-init.sh -y --profile minimal --default-toolchain stable
fi

if [ -f "$HOME/.cargo/env" ]; then
  . "$HOME/.cargo/env"
fi

rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown

mkdir -p pkg dist/pkg dist/vendor
cp target/wasm32-unknown-unknown/release/*.wasm pkg/app.wasm
cp index.html styles.css app.js dist/
cp pkg/app.wasm dist/pkg/app.wasm
cp vendor/xlsx.full.min.js dist/vendor/

echo "Build complete → dist/"
