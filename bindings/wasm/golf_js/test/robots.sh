#!/usr/bin/env bash
# Copyright (C) 2026 Admix Pty. Ltd.
# SPDX-License-Identifier: MIT OR Apache-2.0
set -euo pipefail
exec node "$(dirname "$0")/robots.mjs" "$@"
