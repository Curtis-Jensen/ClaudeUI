#!/bin/zsh
# Builds "ClaudeUI Links.app" into ~/Applications and registers it as the claudeui:// handler.
set -euo pipefail
HERE=${0:A:h}
APP="$HOME/Applications/ClaudeUI Links.app"
PLIST="$APP/Contents/Info.plist"
PB=/usr/libexec/PlistBuddy

rm -rf "$APP"
osacompile -o "$APP" "$HERE/ClaudeUI Links.applescript"
$PB -c "Set :CFBundleIdentifier local.curtis.claudeui-links" "$PLIST" 2>/dev/null \
  || $PB -c "Add :CFBundleIdentifier string local.curtis.claudeui-links" "$PLIST"
$PB -c "Add :LSUIElement bool true" "$PLIST"
$PB -c "Add :CFBundleURLTypes array" "$PLIST"
$PB -c "Add :CFBundleURLTypes:0 dict" "$PLIST"
$PB -c "Add :CFBundleURLTypes:0:CFBundleURLName string ClaudeUI link" "$PLIST"
$PB -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$PLIST"
$PB -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string claudeui" "$PLIST"
# Changing Info.plist breaks osacompile's signature; sign it again, locally.
codesign --force --deep --sign - "$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
echo "Installed $APP"
