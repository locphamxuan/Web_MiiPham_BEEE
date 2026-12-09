import argon2 from 'argon2';

export const hashPassword = (plain: string) => argon2.hash(plain, { type: argon2.argon2id });
export const verifyPassword = (hash: string, plain: string) => argon2.verify(hash, plain).catch(() => false);

let dummy: Promise<string> | undefined;
/** Real hash used when the account does not exist, so response time does not reveal valid emails. */
export const dummyHash = () => (dummy ??= hashPassword('not-a-real-password-placeholder'));
