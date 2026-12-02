import type { ContentBlock } from '../../../shared/types'

/** What the bubble over the face lists: the skills and memory files this conversation used. */
export type ContextSources = { skills: string[]; memories: string[] }

/** Tools that touch a memory file when their `file_path` points at one. */
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit'])
/** A file in a Claude memory folder: `.../.claude/projects/<project>/memory/<name>.md`. */
const MEMORY_FILE = /[\\/]\.claude[\\/]projects[\\/][^\\/]+[\\/]memory[\\/]([^\\/]+)\.md$/

/**
 * The skills loaded (through the Skill tool) and the memory files read or written, in the order
 * they first came up, each named once. MEMORY.md is left out: it is the index every session loads.
 */
export function contextSources(messages: { content: ContentBlock[] }[]): ContextSources {
  const skills = new Set<string>()
  const memories = new Set<string>()
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type !== 'tool_use') continue
      const input = block.toolInput ?? {}
      if (block.toolName === 'Skill' && typeof input.skill === 'string') {
        skills.add(input.skill)
      } else if (FILE_TOOLS.has(block.toolName) && typeof input.file_path === 'string') {
        const name = MEMORY_FILE.exec(input.file_path)?.[1]
        if (name && name !== 'MEMORY') memories.add(name)
      }
    }
  }
  return { skills: [...skills], memories: [...memories] }
}
