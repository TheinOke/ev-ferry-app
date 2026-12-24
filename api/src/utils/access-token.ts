import { createHmac } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { AccountAccess } from '../repositories/auth.repository.js';

const issuer = 'ev-ferry-api';
const audience = 'ev-ferry-api-preview';
export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && uuidPattern.test(value);
}

export function createAccessTokens(secret: Buffer) {
  const key = createHmac('sha256', secret).update('ev-ferry-preview-token').digest();
  const expiresIn = 15 * 60;

  return {
    async sign({ sub, roles, companyAccess }: AccountAccess) {
      const issuedAt = Math.floor(Date.now() / 1_000);
      const accessToken = await new SignJWT({ roles, companyAccess })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(sub).setIssuer(issuer).setAudience(audience)
        .setIssuedAt(issuedAt).setExpirationTime(issuedAt + expiresIn)
        .sign(key);
      return { accessToken, tokenType: 'Bearer', expiresIn };
    },
    async verify(token: string): Promise<AccountAccess | null> {
      const { payload } = await jwtVerify(token, key, {
        issuer, audience, algorithms: ['HS256'], typ: 'JWT',
        requiredClaims: ['exp', 'iat', 'sub'], maxTokenAge: expiresIn,
      });
      const { sub, roles, companyAccess } = payload;
      if (!isUuid(sub) || !Array.isArray(roles) || !roles.every(role => typeof role === 'string')
          || !companyAccess || typeof companyAccess !== 'object'
          || !('all' in companyAccess) || typeof companyAccess.all !== 'boolean'
          || !('companyIds' in companyAccess) || !Array.isArray(companyAccess.companyIds)
          || !companyAccess.companyIds.every(isUuid)) return null;
      return { sub, roles, companyAccess: { all: companyAccess.all, companyIds: companyAccess.companyIds } };
    },
  };
}
