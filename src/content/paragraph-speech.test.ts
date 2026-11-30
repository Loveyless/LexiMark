import { describe, expect, it } from 'vitest'
import { buildParagraphSpeechText, splitSentences } from './paragraph-speech'

describe('paragraph speech', () => {
  it('keeps all sentences together as one paragraph speech request', () => {
    const paragraph = buildParagraphSpeechText([
      '  First sentence.',
      ' Here is the next one?',
      ' And the last!  ',
    ])

    expect(paragraph).toBe('First sentence. Here is the next one? And the last!')
  })

  it('splits paragraph text into sentences without dropping punctuation', () => {
    expect(splitSentences('First sentence. Is this next? Yes!')).toEqual([
      'First sentence.',
      'Is this next?',
      'Yes!',
    ])
    expect(splitSentences('第一句。第二句！')).toEqual(['第一句。', '第二句！'])
  })
})
