import { createContext, useContext } from 'react'

/**
 * Leaving a half-built application has to go through the save prompt. The
 * prompt lives in ApplicationLayout, but the breadcrumb that leaves is
 * rendered by each step, so the guard is published here for it to pick up.
 *
 * Outside an application there is nothing to save and no provider, so the
 * hook returns undefined and the link navigates straight through.
 */
const ApplicationExitContext = createContext(undefined)

export const ApplicationExitProvider = ApplicationExitContext.Provider

export function useApplicationExit() {
  return useContext(ApplicationExitContext)
}
