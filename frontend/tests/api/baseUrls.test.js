// The two API base URLs are read once at module load, so each case has to
// reset the module registry before importing.
import { beforeEach, describe, expect, it, vi } from 'vitest'

async function load() {
  vi.resetModules()
  return import('../../src/api/baseUrls.js')
}

describe('API base URLs', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
  })

  it('are both empty by default, so dev uses relative paths through the proxy', async () => {
    vi.stubEnv('VITE_API_URL', '')
    vi.stubEnv('VITE_PROCESSING_API_URL', '')
    const { PROCESSING_API_URL, SUBMISSION_API_URL } = await load()
    expect(SUBMISSION_API_URL).toBe('')
    expect(PROCESSING_API_URL).toBe('')
  })

  it('point both APIs at VITE_API_URL when only it is set', async () => {
    vi.stubEnv('VITE_API_URL', 'https://gateway.example.org')
    vi.stubEnv('VITE_PROCESSING_API_URL', '')
    const { PROCESSING_API_URL, SUBMISSION_API_URL } = await load()
    expect(SUBMISSION_API_URL).toBe('https://gateway.example.org')
    expect(PROCESSING_API_URL).toBe('https://gateway.example.org')
  })

  it('address the two APIs separately when both are set', async () => {
    vi.stubEnv('VITE_API_URL', 'https://submission.example.org')
    vi.stubEnv('VITE_PROCESSING_API_URL', 'https://processing.example.org')
    const { PROCESSING_API_URL, SUBMISSION_API_URL } = await load()
    expect(SUBMISSION_API_URL).toBe('https://submission.example.org')
    expect(PROCESSING_API_URL).toBe('https://processing.example.org')
  })

  it('strip a trailing slash so paths do not double up', async () => {
    vi.stubEnv('VITE_API_URL', 'https://submission.example.org/')
    vi.stubEnv('VITE_PROCESSING_API_URL', 'https://processing.example.org///')
    const { PROCESSING_API_URL, SUBMISSION_API_URL } = await load()
    expect(SUBMISSION_API_URL).toBe('https://submission.example.org')
    expect(PROCESSING_API_URL).toBe('https://processing.example.org')
  })

  it('trim surrounding whitespace', async () => {
    vi.stubEnv('VITE_API_URL', '  https://submission.example.org  ')
    vi.stubEnv('VITE_PROCESSING_API_URL', '   ')
    const { PROCESSING_API_URL, SUBMISSION_API_URL } = await load()
    expect(SUBMISSION_API_URL).toBe('https://submission.example.org')
    // Whitespace-only is not a configured value; fall back to the other.
    expect(PROCESSING_API_URL).toBe('https://submission.example.org')
  })
})
