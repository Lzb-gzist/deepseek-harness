/**
 * Structural secret redaction for settings values. `role('secret')` fields are
 * removed from a value before it crosses a wire boundary; a sidecar records
 * each schema-declared secret position and whether it currently holds a value,
 * so a configuration surface can render a write-only input without ever
 * receiving the secret itself.
 * @module @deepseek-ai/dsh-settings/redact
 */

import type z from '@deepseek-ai/schemastery'

/**
 * Minimal structural view of a live schemastery node. Only the relations the
 * redactor walks are named; everything else on the instance is ignored.
 */
interface SchemaNode {
  uid?: number
  type?: string
  meta?: { role?: unknown; default?: unknown }
  /** `object` properties, keyed by property name. */
  dict?: Record<string, SchemaNode>
  /** `dict`/`array` element schema, or `transform`/`lazy` input schema. */
  inner?: SchemaNode
  /** `tuple`/`union`/`intersect` member schemas. */
  list?: SchemaNode[]
  /** `dict` key schema. */
  sKey?: SchemaNode
}

/** A schema whose secret-bearing shape cannot be proven safe for a wire. */
export class SettingsWireSafetyError extends TypeError {
  /** Stable machine code for wire adapters that need to contain this failure. */
  readonly code = 'SETTINGS_WIRE_UNSAFE'

  constructor() {
    super('settings schema cannot be safely redacted for wire exposure')
    this.name = 'SettingsWireSafetyError'
  }
}

/** One schema-declared secret position inside a redacted value. */
export interface RedactedSecret {
  /** Path from the section root to the removed field (concrete dict keys and array indexes included). */
  path: string[]
  /** Whether the field held a value before redaction. */
  set: boolean
}

/** A value with every `role('secret')` field removed, plus the removal record. */
export interface RedactedValue {
  /** Detached copy of the input with secret fields absent. */
  value: unknown
  /**
   * Every reachable secret position: object properties always (even unset, so
   * a form knows the slot exists), dict entries and array items only where the
   * value has them.
   */
  secrets: RedactedSecret[]
}

/** Whether a value is a plain data object the walker may recurse into. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function walk(node: SchemaNode | undefined, value: unknown, path: string[], secrets: RedactedSecret[]): unknown {
  if (node === undefined) return value
  if (node.meta?.role === 'secret') {
    secrets.push({ path, set: value !== undefined })
    return undefined
  }
  switch (node.type) {
    case 'object': {
      const properties = node.dict ?? {}
      const source = isRecord(value) ? value : undefined
      const rebuilt: Record<string, unknown> = {}
      if (source !== undefined) {
        for (const [key, entry] of Object.entries(source)) {
          if (key in properties) continue
          rebuilt[key] = entry
        }
      }
      for (const [key, child] of Object.entries(properties)) {
        const stripped = walk(child, source?.[key], [...path, key], secrets)
        if (stripped !== undefined) rebuilt[key] = stripped
      }
      return source === undefined && Object.keys(rebuilt).length === 0 ? value : rebuilt
    }
    case 'dict': {
      if (!isRecord(value)) return value
      const rebuilt: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(value)) {
        const stripped = walk(node.inner, entry, [...path, key], secrets)
        if (stripped !== undefined) rebuilt[key] = stripped
      }
      return rebuilt
    }
    case 'array': {
      if (!Array.isArray(value)) return value
      return value.map((entry, index) => walk(node.inner, entry, [...path, String(index)], secrets))
    }
    case 'tuple': {
      if (!Array.isArray(value)) return value
      return value.map((entry, index) => walk(node.list?.[index], entry, [...path, String(index)], secrets))
    }
    default:
      return value
  }
}

const LEAF_SCHEMA_TYPES = new Set([
  'any',
  'never',
  'const',
  'string',
  'number',
  'boolean',
  'bitset',
  'function',
  'is',
])

/** Every relation in a built-in schemastery node, including opaque ones. */
function schemaChildren(node: SchemaNode): SchemaNode[] {
  switch (node.type) {
    case 'object':
      return Object.values(node.dict ?? {})
    case 'dict':
      return [node.inner, node.sKey].filter((child): child is SchemaNode => child !== undefined)
    case 'array':
    case 'transform':
    case 'lazy':
      return node.inner === undefined ? [] : [node.inner]
    case 'tuple':
    case 'union':
    case 'intersect':
      return node.list ?? []
    default:
      return []
  }
}

/** Whether this node or any relation reachable from it declares a secret. */
function containsSecret(node: SchemaNode, seen = new Set<SchemaNode>()): boolean {
  if (node.meta?.role === 'secret') return true
  if (seen.has(node)) return false
  seen.add(node)
  return schemaChildren(node).some(child => containsSecret(child, seen))
}

/**
 * Prove that every secret-bearing path is one {@link walk} understands. Opaque
 * composition nodes are allowed when their descendants contain no secret, so
 * ordinary enum unions remain wire-compatible. Unknown schema extensions are
 * rejected because their child relation grammar is not known here.
 */
function assertWireSafe(root: SchemaNode): void {
  const seen = new Set<SchemaNode>()
  const visit = (node: SchemaNode): void => {
    if (seen.has(node)) return
    seen.add(node)
    const type = node.type
    if (type === undefined) throw new SettingsWireSafetyError()
    const children = schemaChildren(node)
    if (type === 'union' || type === 'intersect' || type === 'transform' || type === 'lazy') {
      if (node.meta?.role !== 'secret' && children.some(child => containsSecret(child))) {
        throw new SettingsWireSafetyError()
      }
    } else if (type === 'dict') {
      // Dict keys themselves cross the wire. A secret-role key schema is not
      // handled by the value walker and therefore cannot be exposed safely.
      if (node.sKey !== undefined && containsSecret(node.sKey)) throw new SettingsWireSafetyError()
    } else if (type !== 'object' && type !== 'array' && type !== 'tuple' && !LEAF_SCHEMA_TYPES.has(type)) {
      throw new SettingsWireSafetyError()
    }
    for (const child of children) visit(child)
  }
  visit(root)
}

interface SerializedSchemaNode {
  meta?: Record<string, unknown>
}

interface SerializedSchemaEnvelope {
  refs?: Record<string, SerializedSchemaNode>
}

/**
 * Serialize a schema for a settings wire after proving redaction coverage and
 * stripping secret values from every schema default in the detached envelope.
 * Errors from serialization or an unsupported shape are collapsed to a fixed
 * diagnostic so schema callbacks and metadata cannot leak through error text.
 * @param schema - live schema used to validate the namespace.
 * @returns a detached, wire-safe schemastery envelope.
 */
export function serializeSchemaForWire(schema: z<never>): unknown {
  let serialized: unknown
  try {
    serialized = schema.toJSON()
    assertWireSafe(schema)
    const refs = (serialized as SerializedSchemaEnvelope | undefined)?.refs
    if (refs === undefined) throw new SettingsWireSafetyError()
    const seen = new Set<SchemaNode>()
    const sanitize = (node: SchemaNode): void => {
      if (seen.has(node)) return
      seen.add(node)
      if (node.uid === undefined) throw new SettingsWireSafetyError()
      const target = refs[String(node.uid)]
      if (target === undefined) throw new SettingsWireSafetyError()
      if (target.meta !== undefined && Object.hasOwn(target.meta, 'default')) {
        const stripped = walk(node, target.meta['default'], [], [])
        if (stripped === undefined) delete target.meta['default']
        else target.meta['default'] = stripped
      }
      for (const child of schemaChildren(node)) sanitize(child)
    }
    sanitize(schema)
    return serialized
  } catch (error) {
    if (error instanceof SettingsWireSafetyError) throw error
    throw new SettingsWireSafetyError()
  }
}

/**
 * Remove every `role('secret')` field a schema declares from a value. The
 * walker follows `object`, `dict`, `array`, and `tuple` containers; a secret must be
 * declared directly on a field reachable through those containers (a secret
 * buried inside a union branch or transform is not reachable and must not be
 * modeled that way). This pure helper is best-effort; wire surfaces use the
 * fail-closed {@link serializeSchemaForWire} proof first. The input is never mutated.
 * @param schema - live schemastery schema describing the value.
 * @param value - the value to strip; `undefined` yields an empty record with
 *   object-property secret slots still enumerated.
 * @returns the stripped detached value and the ordered secret positions.
 */
export function redactSecrets(schema: z<never>, value: unknown): RedactedValue {
  const secrets: RedactedSecret[] = []
  const stripped = walk(schema, value, [], secrets)
  return { value: stripped, secrets }
}
