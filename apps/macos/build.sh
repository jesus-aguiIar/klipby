#!/bin/sh
set -eu
cd "$(dirname "$0")"
app=dist/Klipby.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" dist/module-cache
cp Info.plist "$app/Contents/Info.plist"
xcrun swiftc -swift-version 5 -module-cache-path dist/module-cache -O main.swift -o "$app/Contents/MacOS/Klipby"
codesign --force --sign "${KLIPBY_SIGN_IDENTITY:--}" --options runtime "$app"
codesign --verify --strict "$app"
