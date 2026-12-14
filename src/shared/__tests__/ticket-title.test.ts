/**
 * Unit tests for formatTicketTitle.
 *
 * The guarantee: a title naming a Linear ticket ends with the ID after Title
 * Case words, and a title without one is never touched.
 */
import { describe, it, expect } from 'vitest'
import { formatTicketTitle, shortenTicketLinks } from '../ticket-title'

describe('shortenTicketLinks', () => {
  const link =
    'https://linear.app/jobnimbus/issue/CORE-10675/define-multi-select-picklist-custom-field-backend-contract'

  it("drops a Linear link's slug when the user said what they want", () => {
    expect(shortenTicketLinks(`Go through the API endpoints for this with me:\n${link}`)).toBe(
      'Go through the API endpoints for this with me:\nCORE-10675'
    )
  })

  it('keeps the slug as the topic when the message is little more than the link', () => {
    expect(shortenTicketLinks(link)).toBe(
      'CORE-10675 (define multi select picklist custom field backend contract)'
    )
  })

  it('shrinks a PR link to PR# and its number', () => {
    expect(
      shortenTicketLinks('review the rounding fix https://github.com/JobNimbus/web/pull/3797/files')
    ).toBe('review the rounding fix PR#3797')
  })
})

describe('formatTicketTitle', () => {
  it('moves a leading ticket ID to the end and Title Cases the words', () => {
    expect(formatTicketTitle('CORE-10675 multi-select picklist backend contract')).toBe(
      'Multi-Select Picklist Backend Contract CORE-10675'
    )
  })

  it('keeps a leading emoji in front', () => {
    expect(formatTicketTitle('📝 ONB-12: fix rounding of the invoice')).toBe(
      '📝 Fix Rounding of the Invoice ONB-12'
    )
  })

  it('leaves a title that already ends with the ID in Title Case', () => {
    expect(formatTicketTitle('Fix Invoice Rounding ONB-1234')).toBe('Fix Invoice Rounding ONB-1234')
  })

  it('leaves titles without a ticket ID alone', () => {
    expect(formatTicketTitle('Fix Invoice Rounding PR#3797')).toBe('Fix Invoice Rounding PR#3797')
    expect(formatTicketTitle('custom fields backend contract')).toBe(
      'custom fields backend contract'
    )
  })

  it('adds back the linked ticket ID when the model left it out', () => {
    const asked =
      'Go through the API endpoints with me:\nhttps://linear.app/jobnimbus/issue/CORE-10675/define-thing'
    expect(formatTicketTitle('📋 Multi-value custom fields API', asked)).toBe(
      '📋 Multi-Value Custom Fields API CORE-10675'
    )
  })

  it('adds back the linked PR number the same way', () => {
    const asked = 'review this https://github.com/JobNimbus/web/pull/3797'
    expect(formatTicketTitle('invoice rounding review', asked)).toBe(
      'Invoice Rounding Review PR#3797'
    )
  })

  it('does not add the ID twice', () => {
    const asked = 'look at https://linear.app/jobnimbus/issue/ONB-12/x please now'
    expect(formatTicketTitle('Fix Rounding ONB-12', asked)).toBe('Fix Rounding ONB-12')
  })

  it('leaves a title that is only the ID alone', () => {
    expect(formatTicketTitle('CORE-10675')).toBe('CORE-10675')
  })
})
