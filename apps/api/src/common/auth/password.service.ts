import { Injectable } from '@nestjs/common';
import { hash as hashPassword, verify as verifyPassword, type Options } from '@node-rs/argon2';
import { assertPasswordAllowed } from './password-policy.js';

const argon2Options: Options = {
  // @node-rs/argon2 exports Algorithm as an ambient const enum; 2 is Algorithm.Argon2id.
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class PasswordService {
  private dummyHashPromise: Promise<string> | undefined;

  async hash(password: string): Promise<string> {
    assertPasswordAllowed(password);
    return hashPassword(password, argon2Options);
  }

  async verify(encodedHash: string, password: string): Promise<boolean> {
    try {
      return await verifyPassword(encodedHash, password);
    } catch {
      return false;
    }
  }

  async verifyOrDummy(encodedHash: string | null, password: string): Promise<boolean> {
    if (encodedHash !== null) return this.verify(encodedHash, password);
    this.dummyHashPromise ??= hashPassword(
      'not-a-real-account-password-dummy-value',
      argon2Options,
    );
    await this.verify(await this.dummyHashPromise, password);
    return false;
  }
}
