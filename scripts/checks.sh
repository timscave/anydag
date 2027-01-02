#!/usr/bin/env bash
#
# The fast tier: everything that needs no browser and no network.
#
# **Two halves, and who runs which** (#258, #1275). `checks.sh static` is everything before the
# unit suite — lint, format, knip, both typechecks and the `check:*` contracts, about fifteen
# seconds on a CI runner — and is what `.githooks/pre-commit` runs, so a commit is cheap enough to
# make as often as the work asks. `checks.sh unit` is the unit suite, about 6,800 tests on up to four
# workers, and is what `.githooks/pre-push` runs: once per push, not once per commit (it was the
# load of a suite on every commit, in several worktrees at once, that failed the timing-sensitive
# tests, #1097). No argument is both, in order — what `npm run checks` and `scripts/gate.sh` run.
# CI runs the halves side by side (`.github/workflows/checks.yml`, the `fast tier` and `unit` jobs),
# and on a pull request the unit job leaves out the `qa/` and api tests the change cannot reach
# (`QA_SELECT` and `API_SELECT`, `vitest.config.ts`); run here they are all there. A step added
# below is in exactly one half, so it is still added everywhere.
#
# **Its length is what decided its shape.** The static half is small enough to sit in a commit hook,
# which is the only thing that makes a hook worth having — a gate people learn to reach past with
# `--no-verify` is worse than no gate, because it looks like coverage. `tsc` is incremental (its build info
# under `node_modules/.cache/tsc/`, so the second run checks what changed), one expression that was
# half of `tsc`'s time rewritten, and the unit suite shares modules between files on up to four
# workers (`vitest.config.ts` says why both are safe).
#
# **Not here**: `npm run lint:promises` (typescript-eslint's type-aware promise rules, about 40 s and
# a 6 GB heap) and the store's contracts over a watched vault (`ANYDAG_TEST_WATCH=1 vitest run
# test/server`) are jobs of their own in CI (`promises` and `store over a kept listing`), and are no
# hook's: a failure of either is found on the pull request and not before the push.
#
# The order is the one that fails fastest: a type error is a shorter thing to read than a test
# failure caused by one.
set -euo pipefail
cd "$(dirname "$0")/.."

part="${1:-all}"
case "$part" in
  all | static | unit) ;;
  *)
    echo "checks.sh: no part '$part' — all (the default), static or unit" >&2
    exit 2
    ;;
esac

# The build's feature switch (`server/features.ts`): the suite runs on, so the routes, the tools and
# the commands it holds are the ones it gates. A test that wants them off passes its own environment
# (`server/features.ts` reads the override each call); `ANYDAG_CLOUD=off` here happens too.
export ANYDAG_CLOUD="${ANYDAG_CLOUD:-on}"

# Named steps rather than `set -x`, because the CI job that used to list these as seven separate
# steps could say which one went red from the step name alone, and running them as one script must
# not cost that.
step() { printf '\n\033[1m— %s\033[0m\n' "$1"; }

if [ "$part" != unit ]; then

# Biome's linter: half a second over the whole tree, so it goes first. The type-aware promise checks
# are `npm run lint:promises` (typescript-eslint, ~40 s) and run in CI as their own job; they are too
# slow for a hook.
step "lint"
npx biome lint .

# Biome's formatter, checking only: a file it would change is a failure, and `npm run format` is the
# fix. A whole-tree reformat is its own commit, listed in `.git-blame-ignore-revs`.
step "format"
npx biome format .

# Unused exports, files and dependencies, and imports of packages `package.json` does not list: the
# count is zero and stays zero, so any finding is a regression. Its exceptions, each with its
# reason, are in `knip.jsonc`. About two seconds over the whole tree.
step "knip"
npx knip

step "typecheck"
npx tsc --noEmit
npx tsc --noEmit -p tsconfig.worker.json

step "check:version"
node scripts/check-version.mjs

step "check:case"
node scripts/check-case.mjs

step "check:theme"
node scripts/check-theme.mjs

step "check:literals"
node scripts/check-literals.mjs

step "check:icons"
node scripts/check-icons.mjs

step "check:skill"
node scripts/check-skill.mjs

step "check:design"
node scripts/check-design.mjs

# A component that catches a failed write and shows no state form (#833): a heuristic over the text
# of `src/`, about a tenth of a second, written down in the script's header.
step "check:states"
node scripts/check-states.mjs

# The landing page's colours are the themes' (`scripts/site-colours.mjs`, #259): the block it writes
# into `site/styles.css` must be what the two Paper themes say, and no colour is typed outside it.
step "check:site-colours"
node scripts/site-colours.mjs --check

# The OpenAPI documents in `docs/api/` are generated from the code (`npm run openapi`); a committed
# copy the code no longer makes is a failure, so an API change shows in review as a diff.
step "check:openapi"
node scripts/openapi.mjs --check

# Duplicated and over-complex code a change adds (#526). About a second each: jscpd compares clone
# fingerprints with the commit the branch forked from, and Biome's cognitive-complexity rule runs
# over the changed files against `scripts/complexity-baseline.json`. Existing clones and functions
# are not a failure, only what the change adds — the whole tree's numbers are the nightly's.
step "check:duplication"
node scripts/check-duplication.mjs

step "check:complexity"
node scripts/check-complexity.mjs

fi

if [ "$part" != static ]; then
  step "unit"
  npx vitest run
fi
