import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '../../../../shared/types'
import { contextSources } from '../context-sources'

const use = (toolName: string, toolInput: Record<string, unknown>): ContentBlock => ({
  type: 'tool_use',
  toolUseId: `${toolName}-${JSON.stringify(toolInput)}`,
  toolName,
  toolInput
})
const MEMORY_DIR = '/Users/me/.claude/projects/-Users-me-app/memory'

describe('contextSources', () => {
  it('names each skill loaded through the Skill tool once, in order', () => {
    const messages = [
      { content: [use('Skill', { skill: 'dev-style' }), use('Skill', { skill: 'budgeting' })] },
      { content: [use('Skill', { skill: 'dev-style', args: 'again' })] }
    ]
    expect(contextSources(messages).skills).toEqual(['dev-style', 'budgeting'])
  })

  it('names memory files that were read, written or edited', () => {
    const messages = [
      {
        content: [
          use('Read', { file_path: `${MEMORY_DIR}/feedback-clickable-links.md` }),
          use('Write', { file_path: `${MEMORY_DIR}/project-new-thing.md`, content: 'x' }),
          use('Edit', { file_path: `${MEMORY_DIR}/feedback-clickable-links.md` })
        ]
      }
    ]
    expect(contextSources(messages).memories).toEqual([
      { name: 'feedback-clickable-links', path: `${MEMORY_DIR}/feedback-clickable-links.md` },
      { name: 'project-new-thing', path: `${MEMORY_DIR}/project-new-thing.md` }
    ])
  })

  it('leaves out the MEMORY.md index and files outside a memory folder', () => {
    const messages = [
      {
        content: [
          use('Read', { file_path: `${MEMORY_DIR}/MEMORY.md` }),
          use('Read', { file_path: '/Users/me/app/memory/notes.md' }),
          use('Bash', { command: `cat ${MEMORY_DIR}/x.md` }),
          { type: 'text', text: 'hello' } as ContentBlock
        ]
      }
    ]
    expect(contextSources(messages)).toEqual({ skills: [], memories: [] })
  })
})
