import { createHmac, randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { AccountAccess } from '../repositories/auth.repository.js';

const issuer = 'ev-ferry-api';
const audience = 'ev-ferry-api-preview';
export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface VerifiedAccessToken extends AccountAccess {
  tokenId: string;
  expiresAt: Date;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && uuidPattern.test(value);
}

export function createAccessTokens(secret: Buffer) {
  const key = createHmac('sha256', secret).update('ev-ferry-preview-token').digest();
  const expiresIn = 15 * 60;

  return {
    async sign({ sub, roles, companyAccess, sessionVersion }: AccountAccess) {
      const issuedAt = Math.floor(Date.now() / 1_000);
      const accessToken = await new SignJWT({ roles, companyAccess, sessionVersion })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(sub).setIssuer(issuer).setAudience(audience)
        .setJti(randomUUID())
        .setIssuedAt(issuedAt).setExpirationTime(issuedAt + expiresIn)
        .sign(key);
      return { accessToken, tokenType: 'Bearer', expiresIn };
    },
    async verify(token: string): Promise<VerifiedAccessToken | null> {
      const { payload } = await jwtVerify(token, key, {
        issuer, audience, algorithms: ['HS256'], typ: 'JWT',
        requiredClaims: ['exp', 'iat', 'sub'], maxTokenAge: expiresIn,
      });
      const { sub, roles, companyAccess, jti, iat, exp, sessionVersion = 0 } = payload;
      if (!isUuid(sub) || !Array.isArray(roles) || !roles.every(role => typeof role === 'string')
          || typeof iat !== 'number' || typeof exp !== 'number'
          || typeof sessionVersion !== 'number' || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0
          || (jti !== undefined && !isUuid(jti))
          || !companyAccess || typeof companyAccess !== 'object'
          || !('all' in companyAccess) || typeof companyAccess.all !== 'boolean'
          || !('companyIds' in companyAccess) || !Array.isArray(companyAccess.companyIds)
          || !companyAccess.companyIds.every(isUuid)) return null;
      // Earlier preview tokens have no jti. Their signed issue time identifies them until they expire.
      return { sub, roles, sessionVersion, companyAccess: { all: companyAccess.all, companyIds: companyAccess.companyIds },
        tokenId: jti ?? `legacy:${iat}`, expiresAt: new Date(exp * 1_000) };
    },
  };
}
