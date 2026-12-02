#!/bin/bash
set -e
npm install
# db:push removed: schema changes are applied manually by Daniel; see MERGE_AND_MIGRATE_CHECKLIST.md
# (docs/scorer/MERGE_AND_MIGRATE_CHECKLIST.md on branch feat/project-scorer-us; not on main until that PR merges)
