import { describe, it, expect } from 'vitest'
import { activeToolsFor, isShortReplyPage } from './limits'

const tools = [
  'profile_map',
  'get_job_application',
  'propose_profile_update',
  'propose_writing_desk_update',
  'propose_cover_letter_update',
  'propose_cover_letter_section_update',
  'submit_feedback',
]

describe('isShortReplyPage', () => {
  it('covers profile, CV and no context only', () => {
    expect([undefined, 'profile' as const, 'cv' as const].map(isShortReplyPage)).toEqual([true, true, true])
    const others = ['writing_desk', 'cover_letter', 'job_application', 'interview_prep'] as const
    expect(others.map(isShortReplyPage)).toEqual([false, false, false, false])
  })
})

describe('activeToolsFor', () => {
  it('leaves out whole-document proposals on short-reply pages', () => {
    expect(activeToolsFor(tools, 'profile', 0)).toEqual([
      'profile_map',
      'get_job_application',
      'propose_profile_update',
      'propose_cover_letter_section_update',
      'submit_feedback',
    ])
  })

  it('offers every tool elsewhere before the last step', () => {
    expect(activeToolsFor(tools, 'writing_desk', 1)).toEqual(tools)
  })

  it('drops the lookups on the last step', () => {
    expect(activeToolsFor(tools, 'writing_desk', 2)).toEqual(tools.slice(2))
    expect(activeToolsFor(tools, undefined, 2)).toEqual([
      'propose_profile_update',
      'propose_cover_letter_section_update',
      'submit_feedback',
    ])
  })
})
