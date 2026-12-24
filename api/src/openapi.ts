const phone = { type: 'string', pattern: '^\\+[1-9][0-9]{7,14}$', example: '+12025550110' };
const otp = { type: 'string', pattern: '^[0-9]{6}$', example: '047219' };

function object(properties: Record<string, object>) {
  return { type: 'object', properties, required: Object.keys(properties) };
}

function json(schema: object) {
  return { 'application/json': { schema } };
}

function error(description: string) {
  return { description, content: json(object({ error: { type: 'string' } })) };
}

const authErrors = {
  400: error('Invalid JSON, phone number, or OTP format'),
  404: { description: 'The sign-in preview is disabled' },
  413: error('Request exceeds the 1 KB limit'),
  503: error('Sign-in temporarily unavailable'),
};

export const openApi = {
  openapi: '3.0.3',
  info: { title: 'EV Ferry API', version: '1.0.0' },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Check API and PostgreSQL connectivity',
        responses: {
          200: { description: 'Database connected', content: json(object({
            status: { type: 'string', enum: ['ok'] }, database: { type: 'string', enum: ['connected'] },
          })) },
          503: { description: 'Database unavailable', content: json(object({
            status: { type: 'string', enum: ['unavailable'] }, database: { type: 'string', enum: ['disconnected'] },
          })) },
        },
      },
    },
    '/auth/sign-in': {
      post: {
        tags: ['Authentication preview'],
        summary: 'Request a development OTP for an eligible account',
        requestBody: { required: true, content: json(object({ phone })) },
        responses: {
          ...authErrors,
          200: { description: 'Six-digit code valid for five minutes', content: json(object({ otp })) },
          403: error('Phone number is ineligible'),
          429: error('An unexpired challenge already exists for this phone'),
        },
      },
    },
    '/auth/verify-otp': {
      post: {
        tags: ['Authentication preview'],
        summary: 'Verify and consume a development OTP',
        description: 'Up to five attempts per code. The JWT contains the account ID in sub, a roles array, and companyAccess with an all flag and companyIds array.',
        requestBody: { required: true, content: json(object({ phone, otp })) },
        responses: {
          ...authErrors,
          200: { description: 'Signed preview access token', content: json(object({
            accessToken: { type: 'string' },
            tokenType: { type: 'string', enum: ['Bearer'] },
            expiresIn: { type: 'integer', example: 900, description: 'Token lifetime in seconds' },
          })) },
          401: error('Code is invalid, expired, used, or out of attempts'),
        },
      },
    },
  },
};
