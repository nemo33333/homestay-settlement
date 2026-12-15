#!/bin/sh
cd "$(dirname "$0")" || exit 1
if command -v python3 >/dev/null 2>&1; then
  python3 server.py
  launch_status=$?
else
  echo 'Install Python 3 from https://www.python.org/downloads/ then run this launcher again.'
  launch_status=1
fi
if [ "$launch_status" -ne 0 ]; then
  printf '\nPress Return to close.'
  read reply
fi
exit "$launch_status"
