import { createHmac, randomInt } from 'node:crypto';
import type { createAuthRepository } from '../repositories/auth.repository.js';
import type { createAccessTokens, VerifiedAccessToken } from '../utils/access-token.js';

export function createAuthService(
  repository: ReturnType<typeof createAuthRepository>, secret: Buffer,
  tokens: ReturnType<typeof createAccessTokens>,
) {
  const otpKey = createHmac('sha256', secret).update('ev-ferry-preview-otp').digest();
  const digest = (phone: string, otp: string) => createHmac('sha256', otpKey).update(`${phone}:${otp}`).digest();

  return {
    async signOut(token: VerifiedAccessToken) {
      await repository.revoke(token.sub, token.tokenId, token.expiresAt);
    },
    async issue(phone: string) {
      const otp = randomInt(1_000_000).toString().padStart(6, '0');
      const status = await repository.issue(phone, digest(phone, otp));
      return status === 'issued' ? { status, otp } as const : { status };
    },
    async verify(phone: string, otp: string) {
      const access = await repository.verify(phone, digest(phone, otp));
      return access ? tokens.sign(access) : null;
    },
  };
}
