import { describe, expect, it } from 'vitest'
import { inject, name } from '@deepseek-ai/dsh-group-chat-tools'

describe('group chat tools plugin', () => {
  it('declares its Cordis name and service dependencies', () => {
    expect(name).toBe('group-chat-tools')
    expect(inject).toContain('groupChat')
    expect(inject).toContain('tools')
  })
})
