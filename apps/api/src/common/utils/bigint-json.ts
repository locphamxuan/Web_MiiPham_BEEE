// BigInt money values (VND) are well below Number.MAX_SAFE_INTEGER; serialize as numbers.
declare global {
  interface BigInt {
    toJSON(): number;
  }
}
Object.defineProperty(BigInt.prototype, 'toJSON', {
  value(this: bigint) {
    return Number(this);
  },
  configurable: true,
  writable: true,
});
export {};
