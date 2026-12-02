import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findMemoryIndex, findSkillFile, skillCandidates, type SkillRoots } from '../skill-path'

let root: string
let roots: SkillRoots

const put = (...parts: string[]): string => {
  const file = path.join(root, ...parts)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, '# skill')
  return file
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'skill-path-'))
  roots = {
    cwd: path.join(root, 'project'),
    home: path.join(root, 'home'),
    tempDirs: [path.join(root, 'tmp', 'claude-501')]
  }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('findSkillFile', () => {
  it("finds the user's own skill", () => {
    const file = put('home', '.claude', 'skills', 'jobnimbus-dev', 'SKILL.md')
    expect(findSkillFile('jobnimbus-dev', roots)).toBe(file)
  })

  it("prefers the project's skill over the user's", () => {
    put('home', '.claude', 'skills', 'deploy', 'SKILL.md')
    const file = put('project', '.claude', 'skills', 'deploy', 'SKILL.md')
    expect(findSkillFile('deploy', roots)).toBe(file)
  })

  it('finds a synced claude.ai skill, with or without its prefix', () => {
    const file = put('home', '.claude', 'skills', 'synced', 'abc_def', 'dev-style', 'SKILL.md')
    expect(findSkillFile('dev-style', roots)).toBe(file)
    expect(findSkillFile('anthropic-skills:dev-style', roots)).toBe(file)
  })

  it("finds the CLI's built-in skill in the temp folder", () => {
    const file = put(
      'tmp',
      'claude-501',
      'bundled-skills',
      '2.1.308',
      'hash',
      'plugin-authoring',
      'SKILL.md'
    )
    expect(findSkillFile('plugin-authoring', roots)).toBe(file)
  })

  it("finds a plugin's skill and a plugin's nested command", () => {
    const cache = ['home', '.claude', 'plugins', 'cache', 'jobnimbus', 'engineering', '3.8.1']
    const skill = put(...cache, 'skills', 'adversarial-review', 'SKILL.md')
    const command = put(...cache, 'commands', 'utilities', 'ship.md')
    expect(findSkillFile('engineering:adversarial-review', roots)).toBe(skill)
    expect(findSkillFile('engineering:utilities:ship', roots)).toBe(command)
  })

  it('takes the newest of several plugin versions', () => {
    const cache = ['home', '.claude', 'plugins', 'cache', 'jobnimbus', 'qa']
    const old = put(...cache, '1.0.0', 'skills', 'bug-triage', 'SKILL.md')
    const fresh = put(...cache, '2.0.0', 'skills', 'bug-triage', 'SKILL.md')
    utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1))
    expect(findSkillFile('qa:bug-triage', roots)).toBe(fresh)
  })

  it('returns null for a skill that is nowhere', () => {
    expect(findSkillFile('nope', roots)).toBeNull()
  })

  it('refuses names that would climb out of the skill folders or glob', () => {
    expect(skillCandidates('../secrets', roots)).toEqual([])
    expect(skillCandidates('a:..:b', roots)).toEqual([])
    expect(skillCandidates('*', roots)).toEqual([])
  })
})

describe('findMemoryIndex', () => {
  it("finds the project's MEMORY.md, its folder named after the path", () => {
    const file = put(
      'home',
      '.claude',
      'projects',
      '-Users-me-Unity-Games-My-Game',
      'memory',
      'MEMORY.md'
    )
    expect(findMemoryIndex('/Users/me/Unity Games/My_Game', roots.home)).toBe(file)
  })

  it('returns null for a project with no memory', () => {
    expect(findMemoryIndex('/Users/me/elsewhere', roots.home)).toBeNull()
  })
})
