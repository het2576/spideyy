// Turns the zod schemas in src/agent/tools.ts into the JSON Schema tool descriptors that both
// providers expect. One source of truth for tool shapes (PRD 8.3).
//
// zod 4 emits JSON Schema; Gemini's function declarations accept only an OpenAPI subset and
// reject the whole request on any keyword they do not know (seen live: "Unknown name
// exclusiveMinimum"). So every schema is translated into that subset:
//   exclusiveMinimum / exclusiveMaximum  ->  minimum / maximum (shifted by one for integers)
//   anyOf [X, null], type [X, "null"]    ->  X with nullable: true
//   const                                ->  a one value enum
//   anything else unknown                ->  dropped ($schema, additionalProperties, default, ...)
// Groq takes the same subset happily, so both providers share one shape.

import { z } from 'zod'
import { toolSchemas } from '../tools'
import type { ToolSchema } from './types'

const KEEP = new Set(['type', 'description', 'enum', 'required', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'nullable', 'format', 'pattern'])

type Json = Record<string, unknown>

function isNull(node: unknown): boolean {
  return node !== null && typeof node === 'object' && (node as Json)['type'] === 'null'
}

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean)
  if (node === null || typeof node !== 'object') return node
  const source = node as Json

  const union = source['anyOf']
  if (Array.isArray(union)) {
    const rest = union.filter((option) => !isNull(option))
    const nullable = rest.length < union.length
    const base: Json = rest.length === 1 ? (clean(rest[0]) as Json) : { anyOf: rest.map(clean) }
    if (typeof source['description'] === 'string') base['description'] = source['description']
    return nullable ? { ...base, nullable: true } : base
  }

  // zod also writes nullable as type: ["string", "null"].
  const rawType = source['type']
  if (Array.isArray(rawType)) {
    const types = rawType.filter((type) => type !== 'null')
    const single: Json = { ...source, type: types.length === 1 ? types[0] : types }
    const cleaned = clean(single) as Json
    return rawType.includes('null') ? { ...cleaned, nullable: true } : cleaned
  }

  const out: Json = {}
  const integer = source['type'] === 'integer'
  for (const [key, value] of Object.entries(source)) {
    if (key === 'properties' && value && typeof value === 'object') {
      out[key] = Object.fromEntries(Object.entries(value as Json).map(([name, child]) => [name, clean(child)]))
    } else if (key === 'items') {
      out[key] = clean(value)
    } else if (key === 'exclusiveMinimum' && typeof value === 'number') {
      out['minimum'] = integer ? Math.floor(value) + 1 : value
    } else if (key === 'exclusiveMaximum' && typeof value === 'number') {
      out['maximum'] = integer ? Math.ceil(value) - 1 : value
    } else if (key === 'const') {
      out['enum'] = [value]
    } else if (KEEP.has(key)) {
      out[key] = value
    }
  }
  // Integers beyond what a JSON number holds safely are noise to the model.
  if (typeof out['maximum'] === 'number' && (out['maximum'] as number) > Number.MAX_SAFE_INTEGER - 1) delete out['maximum']
  if (typeof out['minimum'] === 'number' && (out['minimum'] as number) < Number.MIN_SAFE_INTEGER + 1) delete out['minimum']
  return out
}

export function buildToolSchemas(): ToolSchema[] {
  return toolSchemas().map(({ name, description, schema }) => {
    // io: 'input' keeps fields that have a default out of `required`, which is what the model sees.
    const json = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>
    return { name, description, parameters: clean(json) as Record<string, unknown> }
  })
}
