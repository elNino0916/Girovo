#!/bin/bash
# From a computer without Xcode: copies ios/ to a Mac over SSH and runs ios/build.sh there.
#
#   ios/remote.sh <ssh host> [what ios/build.sh takes]
#
# The Mac keeps its own build folder (~/girovo-ios/build), so a second build is quick.
set -e -o pipefail
HOST=${1:?ssh host}
shift
cd "$(dirname "$0")"
tar czf - --exclude='./build' --exclude='./Girovo.xcodeproj' --exclude='./store' . \
  | ssh "$HOST" 'mkdir -p ~/girovo-ios && cd ~/girovo-ios && find . -mindepth 1 -maxdepth 1 ! -name build -exec rm -rf {} + && tar xzf -'
status=0
ssh "$HOST" "cd ~/girovo-ios && XCODEGEN='${XCODEGEN:-}' bash build.sh $(printf '%q ' "$@")" || status=$?
exit $status
