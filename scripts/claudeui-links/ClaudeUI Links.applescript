-- ClaudeUI Links: owns claudeui:// links for the dev app, which runs the stock Electron.app and so
-- can't declare a URL scheme itself. Each link is dropped into ~/.claude/ui/link-inbox/ for the
-- running ClaudeUI to pick up (src/core/services/link-inbox.ts), then ClaudeUI is brought forward.
-- Build and install with build.sh in this folder.

on open location theURL
	set uiDir to (POSIX path of (path to home folder)) & ".claude/ui"
	-- Written beside the inbox and moved in, so ClaudeUI never reads a half-written link.
	do shell script "mkdir -p " & quoted form of (uiDir & "/link-inbox") & " && tmp=$(mktemp " & quoted form of (uiDir & "/link.XXXXXX") & ") && printf %s " & quoted form of theURL & " > \"$tmp\" && mv \"$tmp\" " & quoted form of (uiDir & "/link-inbox/") & "\"$(date +%s)-$$.link\""
	-- Brings ClaudeUI forward, or starts it when it isn't running.
	do shell script "open " & quoted form of ((POSIX path of (path to home folder)) & "Applications/Claude Curtis.app")
end open location

on run
	display dialog "ClaudeUI Links opens claudeui:// links in ClaudeUI. There is nothing to do here." buttons {"OK"} default button 1
end run
