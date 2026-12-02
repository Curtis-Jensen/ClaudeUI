import { create } from 'zustand'

/**
 * Chats whose archive icon was clicked once: the sidebar row stays faded (back burner) until the
 * second click hides it. Kept here, not in the row, so the fade survives the row being rebuilt.
 */
type FadedSessionsState = {
  faded: Readonly<Record<string, true>>
  setFaded: (sessionId: string, faded: boolean) => void
}

export const useFadedSessions = create<FadedSessionsState>((set, get) => ({
  faded: {},
  setFaded: (sessionId, faded) => {
    if (!!get().faded[sessionId] === faded) return
    const next = { ...get().faded }
    if (faded) next[sessionId] = true
    else delete next[sessionId]
    set({ faded: next })
  }
}))
