// The renderer's only door to the app: typed calls and events from the preload bridge, plus two
// hooks that keep views fresh when the main process says data changed.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiIn, ApiName, ApiOut, EventName, Events, SpideyBridge } from '../../shared/contract'

declare global {
  interface Window {
    spidey: SpideyBridge
  }
}

export const api = {
  call<K extends ApiName>(name: K, ...input: ApiIn<K> extends void ? [] : [ApiIn<K>]): Promise<ApiOut<K>> {
    return window.spidey.call(name, ...input)
  },
  on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void {
    return window.spidey.on(event, listener)
  }
}

export function useEvent<E extends EventName>(event: E, listener: (payload: Events[E]) => void): void {
  const ref = useRef(listener)
  ref.current = listener
  useEffect(() => api.on(event, (payload) => ref.current(payload)), [event])
}

/** Loads a view and reloads it whenever the main process reports a change. */
export function useView<K extends ApiName>(name: K): { data: ApiOut<K> | null; reload: () => void; error: string | null } {
  const [data, setData] = useState<ApiOut<K> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => {
    // Views take no input; the cast tells TypeScript what the contract already guarantees.
    ;(api.call as (name: K) => Promise<ApiOut<K>>)(name)
      .then((next) => {
        setData(next)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorText(reason)))
  }, [name])
  useEffect(() => reload(), [reload])
  useEvent('data.changed', reload)
  useEvent('mode.changed', reload)
  return { data, reload, error }
}

/** IPC errors arrive as "Error invoking remote method 'x': Error: message". Keep the message. */
export function errorText(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^(ZodError|Error): /, '')
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The character's name: the chosen pet's display name (Spidey, Nezuko, Pikachu...), so every label
 * that speaks of the character follows the pet. Starts as "Spidey" until app.info answers.
 */
export function usePetName(): string {
  const [name, setName] = useState('Spidey')
  useEffect(() => {
    void api.call('app.info').then((info) => setName(info.pet.name))
  }, [])
  useEvent('pet.skin', (pet) => setName(pet.name))
  return name
}
