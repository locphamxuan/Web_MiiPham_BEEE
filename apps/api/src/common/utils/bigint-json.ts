// BigInt money values (VND) are well below Number.MAX_SAFE_INTEGER; serialize as numbers.
declare global {
  interface BigInt {
    toJSON(): number;
  }
}
BigInt.prototype.toJSON = function () {
  return Number(this);
};
export {};
