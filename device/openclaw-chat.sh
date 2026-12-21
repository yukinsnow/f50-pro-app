#!/bin/sh
# Chat turn for the F50 OpenClaw tab: terminal agent (deepseek-chat.mjs) inside the chroot.
# Arg1: base64 (UTF-8) of the user message. Prints reply text; exits 1 on failure.
B64="$1"
case "$B64" in ''|*[!A-Za-z0-9+/=]*) echo "bad input" >&2; exit 1 ;; esac
[ ${#B64} -le 8000 ] || { echo "too long" >&2; exit 1; }
export PATH=/usr/local/bin:/usr/bin:/bin
printf '%s' "$B64" | base64 -d | node /host/f50-app/deepseek-chat.mjs
