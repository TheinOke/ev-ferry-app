import { createHmac, randomInt } from 'node:crypto';
import { SignJWT } from 'jose';
import type { createAuthRepository } from '../repositories/auth.repository.js';

export function createAuthService(repository: ReturnType<typeof createAuthRepository>, secret: Buffer) {
  const deriveKey = (purpose: string) => createHmac('sha256', secret).update(purpose).digest();
  const otpKey = deriveKey('ev-ferry-preview-otp');
  const tokenKey = deriveKey('ev-ferry-preview-token');
  const accessTokenLifetime = 15 * 60;
  const digest = (phone: string, otp: string) => createHmac('sha256', otpKey).update(`${phone}:${otp}`).digest();

  return {
    async issue(phone: string) {
      const otp = randomInt(1_000_000).toString().padStart(6, '0');
      const status = await repository.issue(phone, digest(phone, otp));
      return status === 'issued' ? { status, otp } as const : { status };
    },
    async verify(phone: string, otp: string) {
      const access = await repository.verify(phone, digest(phone, otp));
      if (!access) return null;

      const { sub, roles, companyAccess } = access;
      const issuedAt = Math.floor(Date.now() / 1_000);
      const accessToken = await new SignJWT({ roles, companyAccess })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(sub)
        .setIssuer('ev-ferry-api')
        .setAudience('ev-ferry-api-preview')
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + accessTokenLifetime)
        .sign(tokenKey);

      return { accessToken, tokenType: 'Bearer', expiresIn: accessTokenLifetime };
    },
  };
}
