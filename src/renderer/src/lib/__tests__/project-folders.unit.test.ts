import { beforeEach, describe, expect, it } from 'vitest'
import {
  carrySessionFolder,
  createProjectFolder,
  deleteProjectFolder,
  fileSessionInFolderNamed,
  moveProjectToFolder,
  moveSessionToFolder,
  renameProjectFolder,
  resetProjectFoldersForTests,
  setProjectFolderDone,
  setProjectFolderEmoji,
  toggleProjectFolderOpen,
  useProjectFolders
} from '../project-folders'
import { renderHook } from '@testing-library/react'

const KEY = 'sidebar.projectFolders'
const read = (): {
  folders: { id: string; name: string; open: boolean; mode: 'chat' | 'code' }[]
  assignments: Record<string, string>
  sessionAssignments?: Record<string, string>
} => JSON.parse(localStorage.getItem(KEY) ?? '{"folders":[],"assignments":{}}')

describe('project folders', () => {
  beforeEach(() => {
    localStorage.clear()
    resetProjectFoldersForTests()
  })

  it('makes a trimmed folder in the Chat tab unless told the Code tab, and refuses a blank name', () => {
    expect(createProjectFolder('   ')).toBeNull()
    const id = createProjectFolder('  Parked  ')
    const code = createProjectFolder('Work', 'code')
    expect(read().folders).toEqual([
      { id, name: 'Parked', open: true, mode: 'chat' },
      { id: code, name: 'Work', open: true, mode: 'code' }
    ])
  })

  it('files a project in one folder at a time and brings it back', () => {
    const a = createProjectFolder('A')!
    const b = createProjectFolder('B')!
    moveProjectToFolder('proj', a)
    moveProjectToFolder('proj', b)
    expect(read().assignments).toEqual({ proj: b })
    moveProjectToFolder('proj', null)
    expect(read().assignments).toEqual({})
  })

  it('ignores a move into a folder that does not exist', () => {
    moveProjectToFolder('proj', 'nope')
    expect(read().assignments).toEqual({})
  })

  it('renames and folds a folder', () => {
    const id = createProjectFolder('A')!
    renameProjectFolder(id, 'Archive')
    toggleProjectFolderOpen(id)
    expect(read().folders[0]).toEqual({ id, name: 'Archive', open: false, mode: 'chat' })
  })

  it('deleting a folder releases its projects instead of removing them', () => {
    const a = createProjectFolder('A')!
    const b = createProjectFolder('B')!
    moveProjectToFolder('p1', a)
    moveProjectToFolder('p2', b)
    deleteProjectFolder(a)
    expect(read().folders.map((f) => f.id)).toEqual([b])
    expect(read().assignments).toEqual({ p2: b })
  })

  it('survives unreadable storage', () => {
    localStorage.setItem(KEY, '{not json')
    resetProjectFoldersForTests()
    expect(createProjectFolder('A')).not.toBeNull()
  })

  it('files a single thread, moves it between folders and takes it back out', () => {
    const a = createProjectFolder('A')!
    const b = createProjectFolder('B')!
    moveSessionToFolder('s1', a)
    moveSessionToFolder('s1', b)
    expect(read().sessionAssignments).toEqual({ s1: b })
    moveSessionToFolder('s1', null)
    expect(read().sessionAssignments).toEqual({})
  })

  it('deleting a folder releases its threads too', () => {
    const a = createProjectFolder('A')!
    moveSessionToFolder('s1', a)
    deleteProjectFolder(a)
    expect(read().sessionAssignments).toEqual({})
  })

  it('sets one emoji on a folder, keeps a whole joined emoji, and clears it on blank', () => {
    const a = createProjectFolder('A')!
    setProjectFolderEmoji(a, '🔥 hot')
    expect(read().folders[0]).toMatchObject({ emoji: '🔥' })
    setProjectFolderEmoji(a, '👨‍👩‍👧')
    expect(read().folders[0]).toMatchObject({ emoji: '👨‍👩‍👧' })
    setProjectFolderEmoji(a, '  ')
    expect(read().folders[0]).not.toHaveProperty('emoji')
  })
})

describe('filing a thread in a folder by name (session_start folder)', () => {
  beforeEach(() => {
    localStorage.clear()
    resetProjectFoldersForTests()
  })

  it('makes the folder in the given tab, with a leading emoji as its icon, and files the thread', () => {
    const id = fileSessionInFolderNamed('s1', ' 🩹 Paper cuts ', 'code')
    expect(read().folders).toEqual([
      { id, name: 'Paper cuts', emoji: '🩹', open: true, mode: 'code' }
    ])
    expect(read().sessionAssignments).toEqual({ s1: id })
  })

  it('reuses the folder of that name in that tab: with or without the emoji, any case', () => {
    const mine = createProjectFolder('paper cuts', 'code')!
    expect(fileSessionInFolderNamed('s1', '🩹 Paper cuts', 'code')).toBe(mine)
    expect(fileSessionInFolderNamed('s2', 'Paper Cuts', 'code')).toBe(mine)
    const first = fileSessionInFolderNamed('s3', '🩹 Paper cuts', 'code')
    expect(first).toBe(mine)
    expect(read().folders).toHaveLength(1)
    expect(read().sessionAssignments).toEqual({ s1: mine, s2: mine, s3: mine })
  })

  it('keeps each tab to its own folders', () => {
    const chat = createProjectFolder('Paper cuts', 'chat')!
    const code = fileSessionInFolderNamed('s1', 'Paper cuts', 'code')
    expect(code).not.toBe(chat)
    expect(read().folders.map((f) => f.mode)).toEqual(['chat', 'code'])
  })

  it('a name that is only an emoji is the folder name; a blank name files nothing', () => {
    const id = fileSessionInFolderNamed('s1', '🩹', 'chat')
    expect(read().folders).toEqual([{ id, name: '🩹', open: true, mode: 'chat' }])
    expect(fileSessionInFolderNamed('s2', '   ', 'chat')).toBeNull()
    expect(read().sessionAssignments).toEqual({ s1: id })
  })

  it('a re-keyed session keeps its folder', () => {
    const id = fileSessionInFolderNamed('routing-1', 'Paper cuts', 'code')!
    carrySessionFolder('routing-1', 'engine-1')
    expect(read().sessionAssignments).toEqual({ 'engine-1': id })
    carrySessionFolder('unknown', 'other')
    expect(read().sessionAssignments).toEqual({ 'engine-1': id })
  })

  it('marks a folder done (folding it) and back, and the flag survives a reload', () => {
    const id = createProjectFolder('Vibe Nimbus', 'code')!
    setProjectFolderDone(id, true)
    expect(read().folders).toEqual([
      { id, name: 'Vibe Nimbus', open: false, mode: 'code', done: true }
    ])
    resetProjectFoldersForTests()
    expect(renderHook(() => useProjectFolders()).result.current.folders[0].done).toBe(true)
    setProjectFolderDone(id, false)
    expect(read().folders).toEqual([{ id, name: 'Vibe Nimbus', open: false, mode: 'code' }])
  })
})
