import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../stores/replica', () => ({
  // One session this client already saw re-keyed to its engine's id.
  resolveRekeyed: (id: string) => (id === 'routing-old' ? 'engine-new' : id)
}))

import { fileRequestedSession, folderModeFor } from '../folder-filing'
import { useProfile } from '../profile'
import { createProjectFolder, resetProjectFoldersForTests } from '../project-folders'

const KEY = 'sidebar.projectFolders'
const read = (): {
  folders: { id: string; name: string; mode: 'chat' | 'code'; emoji?: string }[]
  sessionAssignments?: Record<string, string>
} => JSON.parse(localStorage.getItem(KEY) ?? '{"folders":[]}')

describe('filing a session the host asked to file (session:file-in-folder)', () => {
  beforeEach(() => {
    localStorage.clear()
    resetProjectFoldersForTests()
    useProfile.setState({ chatDir: '/Users/me/Chat' })
  })

  it('picks the tab the way the sidebar does: inside the chat folder is Chat, anything else Code', () => {
    expect(folderModeFor('/Users/me/Chat/notes', '/Users/me/Chat')).toBe('chat')
    expect(folderModeFor('/Users/me/repos/app', '/Users/me/Chat')).toBe('code')
    expect(folderModeFor('/Users/me/repos/app', '')).toBe('code')
    expect(folderModeFor('', '/Users/me/Chat')).toBe('code')
  })

  it('files a repo session in a Code folder it makes, emoji and all', () => {
    fileRequestedSession('s1', { folder: '🩹 Paper cuts', cwd: '/Users/me/repos/app' })
    const [folder] = read().folders
    expect(folder).toMatchObject({ name: 'Paper cuts', emoji: '🩹', mode: 'code' })
    expect(read().sessionAssignments).toEqual({ s1: folder.id })
  })

  it('reuses an existing folder of that name, and files several sessions into it', () => {
    const mine = createProjectFolder('Paper cuts', 'code')!
    fileRequestedSession('s1', { folder: '🩹 Paper cuts', cwd: '/Users/me/repos/a' })
    fileRequestedSession('s2', { folder: '🩹 Paper cuts', cwd: '/Users/me/repos/b' })
    expect(read().folders).toHaveLength(1)
    expect(read().sessionAssignments).toEqual({ s1: mine, s2: mine })
  })

  it('files a session under the id it was re-keyed to on this client', () => {
    fileRequestedSession('routing-old', { folder: 'Paper cuts', cwd: '/Users/me/repos/a' })
    expect(Object.keys(read().sessionAssignments ?? {})).toEqual(['engine-new'])
  })

  it('ignores a malformed request', () => {
    fileRequestedSession('', { folder: 'Paper cuts', cwd: '/x' })
    fileRequestedSession('s1', undefined)
    fileRequestedSession('s1', { folder: '  ', cwd: '/x' })
    fileRequestedSession('s1', { folder: 3, cwd: '/x' })
    expect(read().folders).toEqual([])
  })
})
