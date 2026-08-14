/**
 * Define one enumerable own data property without invoking Object.prototype setters.
 * @param target - object receiving the property.
 * @param key - JSON property name to define verbatim.
 * @param value - JSON-shaped value stored under the property.
 */
export function defineJsonProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}
