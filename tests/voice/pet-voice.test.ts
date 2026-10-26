// Pets with a voice of their own (Nezuko speaks with a female voice).
import { describe, expect, it } from 'vitest'
import { defaultVoice, fishVoiceFor, parseVoiceMap, voicePackFor, petKokoroVoice, petSarvamSpeaker, petVoice } from '../../src/voice/pet-voice'

const installed = ['Albert', 'Flo (English (US))', 'Flo (English (UK))', 'Samantha', 'Tara']

describe('petVoice', () => {
  it('gives Nezuko her own female voice', () => {
    expect(petVoice('nezuko', installed)).toBe('Flo (English (US))')
  })

  it('falls back to the next installed choice', () => {
    expect(petVoice('nezuko', ['Albert', 'Samantha'])).toBe('Samantha')
    expect(petVoice('nezuko', ['Tara'])).toBe('Tara')
  })

  it('returns null when none of her voices is installed, so the Settings voice is used', () => {
    expect(petVoice('nezuko', ['Albert'])).toBeNull()
    expect(petVoice('nezuko', [])).toBeNull()
  })

  it('leaves every other pet on the Settings voice', () => {
    expect(petVoice('capvolt', installed)).toBeNull()
    expect(petVoice('boba', installed)).toBeNull()
    expect(petVoice('spidey', installed)).toBeNull()
  })
})

describe('petSarvamSpeaker', () => {
  it('gives Nezuko a high Sarvam voice and leaves other pets on the Settings speaker', () => {
    expect(petSarvamSpeaker('nezuko')).toBe('priya')
    expect(petSarvamSpeaker('boba')).toBeNull()
  })
})

describe('defaultVoice', () => {
  it('prefers a natural voice and skips novelty ones like Albert', () => {
    expect(defaultVoice(['Albert', 'Daniel', 'Samantha'])).toBe('Samantha')
    expect(defaultVoice(['Albert', 'Daniel'])).toBe('Daniel')
  })

  it('returns null when nothing preferred is installed so the system voice is used', () => {
    expect(defaultVoice(['Albert', 'Bad News'])).toBeNull()
  })
})

describe('petKokoroVoice', () => {
  it('gives Nezuko a bright female voice and leaves other pets on the Settings voice', () => {
    expect(petKokoroVoice('nezuko')).toBe('af_bella')
    expect(petKokoroVoice('boba')).toBeNull()
  })
})

describe('fishVoiceFor', () => {
  it("uses the pet's own Fish Audio voice, else the default", () => {
    const map = parseVoiceMap('{"nezuko":"abc123","pikachu":"  "}')
    expect(fishVoiceFor('nezuko', map, 'default-id')).toBe('abc123')
    expect(fishVoiceFor('pikachu', map, 'default-id')).toBe('default-id')
    expect(fishVoiceFor('doraemon', map, 'default-id')).toBe('default-id')
  })

  it('reads a broken or odd map as empty, keeping only string ids', () => {
    expect(parseVoiceMap('not json')).toEqual({})
    expect(parseVoiceMap('[1,2]')).toEqual({})
    expect(parseVoiceMap('{"a":"x","b":5}')).toEqual({ a: 'x' })
  })
})

describe('voicePackFor', () => {
  it('Noir Webling shares Spidey\'s voice pack; every other pet has its own', () => {
    expect(voicePackFor('noir-webling')).toBe('noir-webling-red')
    expect(voicePackFor('noir-webling-red')).toBe('noir-webling-red')
    expect(voicePackFor('nezuko')).toBe('nezuko')
  })
})
