import { json, type RequestHandler } from 'express';

const parseJson = json({ limit: '1kb' });
const phonePattern = /^\+[1-9][0-9]{7,14}$/;

export const validateSignInPhone: RequestHandler = (request, response, next) => {
  response.set('Cache-Control', 'no-store');

  parseJson(request, response, (error?: { status?: number }) => {
    if (error) {
      const status = error.status ?? 400;
      response.status(status).json({ error: 'Invalid JSON request' });
      return;
    }

    const input: unknown = request.body?.phone;
    const phone = typeof input === 'string' ? input.trim() : '';
    if (!phonePattern.test(phone)) {
      response.status(400).json({ error: 'Provide a phone number in international E.164 format' });
      return;
    }

    response.locals.signInPhone = phone;
    next();
  });
};

export const validateSignInOtp: RequestHandler = (request, response, next) => {
  const otp: unknown = request.body?.otp;
  if (typeof otp !== 'string' || otp.length !== 6 || !/^[0-9]+$/.test(otp)) {
    response.status(400).json({ error: 'Provide the six-digit code as a string' });
    return;
  }

  response.locals.signInOtp = otp;
  next();
};
