/**
 * JSON replacer for BigInt money values (VND, far below Number.MAX_SAFE_INTEGER): serialized as plain numbers.
 * Installed as Express's "json replacer" so API responses never hit "Do not know how to serialize a BigInt",
 * without patching the global BigInt prototype.
 */
export const bigintReplacer = (_key: string, value: unknown) => (typeof value === 'bigint' ? Number(value) : value);
