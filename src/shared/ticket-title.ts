/**
 * Session titles about a Linear ticket read like PR titles: a few Title Case
 * words saying what it is about, then the ticket ID ("Fix Invoice Rounding
 * ONB-1234"). The title model often ignores that instruction and leads with
 * the ID in sentence case, so the generated title is reshaped here.
 */

const TICKET_ID = /\b[A-Z][A-Z0-9]*-\d+\b/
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

/** Move a Linear ticket ID to the end of `title` and Title Case the rest; titles without one are returned as is. */
export function formatTicketTitle(title: string): string {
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
