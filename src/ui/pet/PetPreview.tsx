// A small pet for the panel header, the pet picker and onboarding.
import type { JSX } from 'react'
import type { PetInfo } from '../../shared/contract'
import { PetCanvas } from './PetCanvas'
import type { Anim } from './sheet'

export function PetPreview({ pet, size = 72, animate = false, state = 'idle' }: { pet: PetInfo; size?: number; animate?: boolean; state?: Anim }): JSX.Element {
  return <PetCanvas pet={pet} anim={state} width={size} still={!animate} className="pet-preview" />
}
