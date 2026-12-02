/**
 * Finds the file behind a skill name the model loaded with the Skill tool, so the face's
 * thought bubble can open it. Names come in a few shapes, each living somewhere else:
 *
 * - `jobnimbus-dev`: the project's or the user's own skills folder, the claude.ai skills synced
 *   into `~/.claude/skills/synced`, or the CLI's built-in skills unpacked under the temp folder
 * - `anthropic-skills:dev-style`: a synced claude.ai skill
 * - `engineering:utilities:ship`: a plugin's skill or command, in the plugin cache
 *
 * No Electron imports, so it unit-tests without booting an app.
 */

import { globSync, statSync } from 'node:fs'
import path from 'node:path'

export interface SkillRoots {
  /** The session's working folder, for project skills. */
  cwd?: string
  home: string
  /** Folders the CLI unpacks its built-in skills under (`/private/tmp/claude-<uid>`). */
  tempDirs: string[]
}

/** The places a skill called `name` could be, most specific first, as glob patterns. */
export function skillCandidates(name: string, roots: SkillRoots): string[] {
  const claude = path.join(roots.home, '.claude')
  const synced = path.join(claude, 'skills', 'synced', '*')
  const parts = name.split(':')
  if (
    parts.some((part) => part === '' || part === '.' || part === '..' || /[*?[\]{}\\/]/.test(part))
  ) {
    return []
  }
  if (parts.length === 1) {
    return [
      ...(roots.cwd ? [path.join(roots.cwd, '.claude', 'skills', name, 'SKILL.md')] : []),
      path.join(claude, 'skills', name, 'SKILL.md'),
      path.join(synced, name, 'SKILL.md'),
      ...roots.tempDirs.map((dir) => path.join(dir, 'bundled-skills', '*', '*', name, 'SKILL.md')),
      ...(roots.cwd ? [path.join(roots.cwd, '.claude', 'commands', `${name}.md`)] : []),
      path.join(claude, 'commands', `${name}.md`)
    ]
  }
  const [plugin, ...rest] = parts
  const last = rest[rest.length - 1]
  const plugins = path.join(claude, 'plugins', 'cache', '*', plugin, '*')
  return [
    ...(plugin === 'anthropic-skills' ? [path.join(synced, ...rest, 'SKILL.md')] : []),
    path.join(plugins, 'skills', ...rest, 'SKILL.md'),
    path.join(plugins, 'commands', ...rest) + '.md',
    path.join(plugins, 'skills', last, 'SKILL.md'),
    path.join(plugins, 'commands', `${last}.md`)
  ]
}

/** The skill's file, or null when none of its places has one. Several versions: the newest. */
export function findSkillFile(name: string, roots: SkillRoots): string | null {
  for (const pattern of skillCandidates(name, roots)) {
    const found = globSync(pattern)
      .map((file) => {
        try {
          const stat = statSync(file)
          return stat.isFile() ? { file, mtime: stat.mtimeMs } : null
        } catch {
          return null
        }
      })
      .filter((hit) => hit !== null)
      .sort((a, b) => b.mtime - a.mtime)
    if (found.length > 0) return found[0].file
  }
  return null
}

/**
 * The memory index Claude Code loads into every session started in `cwd`, or null when that
 * project has none. Its folder is named after the path with every other character turned into
 * `-`: `/Users/me/Unity Games/My_Game` → `-Users-me-Unity-Games-My-Game`.
 */
export function findMemoryIndex(cwd: string, home: string): string | null {
  const file = path.join(
    home,
    '.claude',
    'projects',
    cwd.replace(/[^a-zA-Z0-9]/g, '-'),
    'memory',
    'MEMORY.md'
  )
  try {
    return statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}
