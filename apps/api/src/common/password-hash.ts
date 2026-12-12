import { compare, hash } from '@node-rs/bcrypt';

/**
 * LP-379: every password hash is made and checked here, by a native bcrypt that works on another
 * thread. The JavaScript one kept the whole server busy for each sign-in, 2 seconds in production.
 * It reads and writes the same `$2b$12$` hashes, so nobody signs in again and either can be used.
 */
export const BCRYPT_ROUNDS = 12;

export const hashPassword = (password: string): Promise<string> => hash(password, { cost: BCRYPT_ROUNDS });

/** Whether `password` made `stored`. A stored value that is no bcrypt hash matches nothing. */
export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  try {
    return await compare(password, stored);
  } catch {
    return false;
  }
}
