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

const security = [{ bearerAuth: [] }];
const accessErrors = {
  401: error('A valid Bearer token is required'),
  403: error('Current account access does not permit this action'),
  404: { description: 'The sign-in preview is disabled' },
  503: error('Account access temporarily unavailable'),
};
const uuid = { type: 'string', format: 'uuid' };
const allowed = { type: 'boolean', enum: [true] };

export const openApi = {
  openapi: '3.0.3',
  info: { title: 'EV Ferry API', version: '1.0.0' },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  },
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
          429: error('An unused, unexpired challenge already exists for this phone'),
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
    '/auth/sign-out': {
      post: {
        tags: ['Authentication preview'], security,
        summary: 'Sign out and revoke the current Bearer token',
        responses: {
          200: { description: 'Token revoked', content: json(object({ signedOut: { type: 'boolean', enum: [true] } })) },
          401: error('A valid Bearer token is required'),
          404: { description: 'The sign-in preview is disabled' },
          503: error('Sign-out temporarily unavailable'),
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Access checks'], security,
        summary: 'Read the current access granted by this token',
        responses: {
          ...accessErrors,
          200: { description: 'Account access', content: json(object({
            sub: uuid,
            roles: { type: 'array', items: { type: 'string' } },
            companyAccess: object({ all: { type: 'boolean' }, companyIds: { type: 'array', items: uuid } }),
          })) },
        },
      },
    },
    '/auth/dispatch-access': {
      get: {
        tags: ['Access checks'], security,
        summary: 'Check root or dispatcher permissions',
        responses: {
          ...accessErrors,
          200: { description: 'Dispatch access granted', content: json(object({ allowed })) },
        },
      },
    },
    '/auth/companies': {
      get: {
        tags: ['Access checks'], security,
        summary: 'List active companies the current account can access',
        responses: {
          ...accessErrors,
          200: { description: 'Companies sorted by name', content: json(object({
            companies: { type: 'array', items: object({ id: uuid, name: { type: 'string' } }) },
          })) },
        },
      },
    },
    '/auth/companies/{companyId}/access': {
      get: {
        tags: ['Access checks'], security,
        summary: 'Check root or scoped HR access to a company',
        parameters: [{ name: 'companyId', in: 'path', required: true, schema: uuid }],
        responses: {
          ...accessErrors,
          400: error('Company ID must be a UUID'),
          200: { description: 'Company access granted', content: json(object({ allowed, companyId: uuid })) },
        },
      },
    },
  },
};
