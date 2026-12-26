import type { RequestHandler } from 'express';
import type { AccountAccess } from '../repositories/auth.repository.js';
import { uuidPattern, type VerifiedAccessToken } from '../utils/access-token.js';

export function verifyBearerToken(verify: (token: string) => Promise<VerifiedAccessToken | null>): RequestHandler {
  return async (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    const token = /^Bearer +([^\s,]+)$/i.exec(request.get('authorization') ?? '')?.[1];
    const claims = token ? await verify(token).catch(() => null) : null;
    if (!claims) {
      response.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'A valid Bearer token is required' });
      return;
    }

    response.locals.verifiedAccessToken = claims;
    next();
  };
}

export function authenticateAccess(
  getAccess: (accountId: string) => Promise<AccountAccess | null>,
  isRevoked: (accountId: string, tokenId: string) => Promise<boolean>,
): RequestHandler {
  return async (_request, response, next) => {
    const claims: VerifiedAccessToken | undefined = response.locals.verifiedAccessToken;
    if (!claims) {
      response.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'A valid Bearer token is required' });
      return;
    }

    let current: AccountAccess | null;
    try {
      if (await isRevoked(claims.sub, claims.tokenId)) {
        response.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'This access token has been revoked' });
        return;
      }
      current = await getAccess(claims.sub);
    } catch {
      response.status(503).json({ error: 'Account access temporarily unavailable' });
      return;
    }
    if (current && current.sessionVersion !== claims.sessionVersion) {
      response.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'This access token has been revoked' });
      return;
    }
    const roles = claims.roles.filter(role => current?.roles.includes(role));
    if (!current || roles.length === 0) {
      response.status(403).json({ error: 'Account access is no longer available' });
      return;
    }

    const access: AccountAccess = {
      sub: claims.sub,
      sessionVersion: claims.sessionVersion,
      roles,
      companyAccess: {
        all: roles.includes('root_admin') && claims.companyAccess.all && current.companyAccess.all,
        companyIds: claims.companyAccess.companyIds.filter(id => current.companyAccess.companyIds.includes(id)),
      },
    };
    response.locals.accountAccess = access;
    next();
  };
}

export function requireRole(...allowed: string[]): RequestHandler {
  return (_request, response, next) => {
    const access: AccountAccess | undefined = response.locals.accountAccess;
    if (!access?.roles.some(role => allowed.includes(role))) {
      response.status(403).json({ error: 'Role does not permit this action' });
      return;
    }
    next();
  };
}

export function requireCompanyAccess(): RequestHandler<{ companyId: string }> {
  return (request, response, next) => {
    const companyId = request.params.companyId.toLowerCase();
    if (companyId.length !== 36 || !uuidPattern.test(companyId)) {
      response.status(400).json({ error: 'Company ID must be a UUID' });
      return;
    }
    const access: AccountAccess | undefined = response.locals.accountAccess;
    if (!access?.companyAccess.all && !access?.companyAccess.companyIds.includes(companyId)) {
      response.status(403).json({ error: 'Company access is forbidden' });
      return;
    }
    next();
  };
}
