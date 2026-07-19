#!/usr/bin/env bash
# =============================================================================
# scripts/sync-programs.sh
#
# Auto-discovers every Anchor program in programs/, rebuilds its IDL, copies
# the JSON into app/src/generated/idl/, and regenerates the TypeScript program
# registry (app/src/generated/programs.ts).
#
# Run from workspace root:   bash scripts/sync-programs.sh
# Or via npm script:         npm run sync  (see root package.json)
#
# Adding a new contract:
#   1. scaffold:  anchor new <name>       (inside programs/)
#   2. implement: edit programs/<name>/src/lib.rs
#   3. run this script to rebuild IDLs and update the registry
#   4. add NEXT_PUBLIC_<NAME>_PROGRAM_ID=<id> to app/.env.local
# =============================================================================
set -euo pipefail

WORKSPACE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROGRAMS_DIR="$WORKSPACE_ROOT/programs"
GENERATED_DIR="$WORKSPACE_ROOT/app/src/generated"
IDL_OUT="$GENERATED_DIR/idl"

echo ""
echo "╔══════════════════════════════════════╗"
echo "║  PITCH — Program Sync                ║"
echo "╚══════════════════════════════════════╝"
echo ""

mkdir -p "$IDL_OUT"

# ── Collect programs ──────────────────────────────────────────────────────────
declare -a NAMES=()
declare -A PROG_IDS=()

for dir in "$PROGRAMS_DIR"/*/; do
  name=$(basename "$dir")
  [[ -f "$dir/src/lib.rs" ]] || { echo "  ⚠  Skipping $name (no src/lib.rs)"; continue; }

  echo "  📦 $name — building IDL..."
  (cd "$WORKSPACE_ROOT" && anchor idl build -p "$name" -o "$IDL_OUT/${name}.json") \
    || { echo "  ❌ IDL build failed for $name"; exit 1; }

  prog_id=$(node -e "console.log(require('$IDL_OUT/${name}.json').address)" 2>/dev/null \
            || grep -oP '(?<="address": ")[^"]+' "$IDL_OUT/${name}.json" | head -1)

  NAMES+=("$name")
  PROG_IDS["$name"]="$prog_id"
  echo "     ✅  $prog_id"
done

# ── Generate programs.ts ──────────────────────────────────────────────────────
REG="$GENERATED_DIR/programs.ts"

cat > "$REG" <<'HEADER'
// ============================================================
// AUTO-GENERATED — DO NOT EDIT MANUALLY
// Regenerate: bash scripts/sync-programs.sh
// ============================================================
/* eslint-disable */
import { Program, AnchorProvider, Idl } from "@coral-xyz/anchor";

HEADER

# Imports
for name in "${NAMES[@]}"; do
  pascal=$(echo "$name" | sed -r 's/(^|_)([a-z])/\U\2/g')
  echo "import ${pascal}Idl from \"./idl/${name}.json\";" >> "$REG"
done

cat >> "$REG" <<'TYPES'

export interface ProgramEntry {
  idl: Idl;
  /** env var name that holds the on-chain program address */
  envKey: string;
  /** fallback ID extracted from the compiled IDL */
  defaultId: string;
}

export const PROGRAM_REGISTRY: Record<string, ProgramEntry> = {
TYPES

for name in "${NAMES[@]}"; do
  pascal=$(echo "$name" | sed -r 's/(^|_)([a-z])/\U\2/g')
  upper=$(echo "$name" | tr '[:lower:]' '[:upper:]')
  id="${PROG_IDS[$name]}"
  cat >> "$REG" <<ENTRY
  "$name": {
    idl: ${pascal}Idl as Idl,
    envKey: "NEXT_PUBLIC_${upper}_PROGRAM_ID",
    defaultId: "$id",
  },
ENTRY
done

cat >> "$REG" <<'FOOTER'
};

/**
 * Initialise an Anchor Program client for every entry in the registry.
 * Missing NEXT_PUBLIC_* env vars fall back to the compiled defaultId.
 * Any program that fails to initialise is skipped with a console warning.
 */
export function initializePrograms(
  provider: AnchorProvider
): Record<string, Program> {
  const programs: Record<string, Program> = {};

  for (const [name, entry] of Object.entries(PROGRAM_REGISTRY)) {
    // Next.js inlines NEXT_PUBLIC_ vars at build time; dynamic access won't work.
    // The registry generator writes the correct envKey so the bundle includes them.
    const programId: string =
      (typeof process !== "undefined" &&
        process.env[entry.envKey]) ||
      entry.defaultId;

    if (!programId) {
      console.warn(
        `[PITCH] Program ID missing for "${name}". ` +
          `Set ${entry.envKey} in app/.env.local`
      );
      continue;
    }

    try {
      const idl = { ...entry.idl, address: programId } as Idl;
      programs[name] = new Program(idl, provider);
    } catch (err) {
      console.error(`[PITCH] Failed to init program "${name}":`, err);
    }
  }

  return programs;
}

export type ProgramName = keyof typeof PROGRAM_REGISTRY;
FOOTER

echo ""
echo "  📝 Generated $REG"
echo ""
echo "  Programs synced:"
for name in "${NAMES[@]}"; do
  upper=$(echo "$name" | tr '[:lower:]' '[:upper:]')
  echo "     • $name  →  ${PROG_IDS[$name]}"
done
echo ""
echo "  Add to app/.env.local if missing:"
for name in "${NAMES[@]}"; do
  upper=$(echo "$name" | tr '[:lower:]' '[:upper:]')
  echo "     NEXT_PUBLIC_${upper}_PROGRAM_ID=${PROG_IDS[$name]}"
done
echo ""
echo "✅  Sync complete."
