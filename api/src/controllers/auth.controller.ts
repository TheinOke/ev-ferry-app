import type { RequestHandler } from 'express';
import type { createAuthService } from '../services/auth.service.js';

export function createAuthController(service: ReturnType<typeof createAuthService>) {
  const signIn: RequestHandler = async (_request, response) => {
    try {
      const result = await service.issue(response.locals.signInPhone);
      if (result.status === 'ineligible') {
        response.status(403).json({ error: 'Sign-in unavailable for this phone number' });
      } else if (result.status === 'limited') {
        response.status(429).json({ error: 'Use the current code or wait for it to expire before requesting another' });
      } else {
        response.json({ otp: result.otp });
      }
    } catch {
      response.status(503).json({ error: 'Sign-in temporarily unavailable' });
    }
  };

  const verifyOtp: RequestHandler = async (_request, response) => {
    try {
      const token = await service.verify(response.locals.signInPhone, response.locals.signInOtp);
      if (token) {
        response.json(token);
      } else {
        response.status(401).json({ error: 'Invalid or expired code' });
      }
    } catch {
      response.status(503).json({ error: 'Sign-in temporarily unavailable' });
    }
  };

  const signOut: RequestHandler = async (_request, response) => {
    try {
      await service.signOut(response.locals.verifiedAccessToken);
      response.json({ signedOut: true });
    } catch {
      response.status(503).json({ error: 'Sign-out temporarily unavailable' });
    }
  };

  return { signIn, verifyOtp, signOut };
}
