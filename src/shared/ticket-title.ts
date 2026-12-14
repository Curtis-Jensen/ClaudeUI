/**
 * Session titles about a Linear ticket read like PR titles: a few Title Case
 * words saying what it is about, then the ticket ID ("Fix Invoice Rounding
 * ONB-1234"). The title model often ignores that instruction and leads with
 * the ID in sentence case, so the generated title is reshaped here.
 */

const TICKET_ID = /\bPR#\d+\b|\b[A-Z][A-Z0-9]*-\d+\b/
const LEADING_EMOJI = /^(\p{Extended_Pictographic}️?\s*)/u
const SMALL_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'by',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'vs',
  'with'
])

const capitalize = (part: string): string => part.charAt(0).toUpperCase() + part.slice(1)

function titleCase(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) =>
      i > 0 && SMALL_WORDS.has(word) ? word : word.split('-').map(capitalize).join('-')
    )
    .join(' ')
}

const LINEAR_LINK =
  /https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Z][A-Z0-9]*-\d+)(?:\/([\w-]+))?\S*/g
const PR_LINK = /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/(\d+)\S*/g
/** Fewer of the user's own words than this, and a Linear link's slug is kept as the topic. */
const MIN_OWN_WORDS = 3

/**
 * Shrink Linear and PR links in the text sent to the title model to their ID
 * ("CORE-10675", "PR#3797"), so the title follows what the user asked rather
 * than the ticket's own name in the link's slug. When the user wrote little
 * besides the link, the slug is kept in brackets as the only topic there is.
 */
export function shortenTicketLinks(text: string): string {
  const ownWords = text
    .replace(LINEAR_LINK, ' ')
    .replace(PR_LINK, ' ')
    .split(/\s+/)
    .filter(Boolean).length
  const keepSlug = ownWords < MIN_OWN_WORDS
  return text
    .replace(LINEAR_LINK, (_, id: string, slug?: string) =>
      keepSlug && slug ? `${id} (${slug.replace(/-/g, ' ')})` : id
    )
    .replace(PR_LINK, (_, n: string) => `PR#${n}`)
}

/** The first Linear ticket or PR the user linked in `text` ("CORE-10675", "PR#3797"). */
export function linkedTicketId(text: string): string | undefined {
  const linear = new RegExp(LINEAR_LINK.source).exec(text)
  const pr = new RegExp(PR_LINK.source).exec(text)
  if (linear && (!pr || linear.index < pr.index)) return linear[1]
  return pr ? `PR#${pr[1]}` : undefined
}

/**
 * Shape a generated title about a ticket or PR: Title Case words, then the ID
 * at the end. The model sometimes leaves the ID out, so the one the user
 * linked in `conversationText` is added back. Titles with neither are
 * returned as is.
 */
export function formatTicketTitle(title: string, conversationText = ''): string {
  const linked = linkedTicketId(conversationText)
  if (linked && !title.includes(linked)) title = `${title} ${linked}`
  const id = title.match(TICKET_ID)?.[0]
  if (!id) return title
  const emoji = title.match(LEADING_EMOJI)?.[1] ?? ''
  const rest = title
    .slice(emoji.length)
    .replace(id, ' ')
    .replace(/^[\s:–—-]+|[\s:–—-]+$/g, '')
  if (!rest) return title
  return `${emoji}${titleCase(rest)} ${id}`
}
