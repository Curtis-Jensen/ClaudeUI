/**
 * Unit tests for formatTicketTitle.
 *
 * The guarantee: a title naming a Linear ticket ends with the ID after Title
 * Case words, and a title without one is never touched.
 */
import { describe, it, expect } from 'vitest'
import { formatTicketTitle } from '../ticket-title'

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

  it('leaves a title that is only the ID alone', () => {
    expect(formatTicketTitle('CORE-10675')).toBe('CORE-10675')
  })
})
