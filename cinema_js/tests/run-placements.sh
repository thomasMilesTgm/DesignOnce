#!/bin/sh
# Copyright (C) 2026 Admix Pty. Ltd.
# SPDX-License-Identifier: MIT OR Apache-2.0
exec "$1" "$(dirname "$0")/run-placements.mjs" "$2" "$3"
