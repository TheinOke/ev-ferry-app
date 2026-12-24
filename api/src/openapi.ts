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
const lineStatus = { type: 'string', enum: ['active', 'retired'] };
const lineText = { type: 'string', minLength: 1, pattern: '\\S' };
const description = { type: 'string', nullable: true };
const lineProperties = { code: lineText, name: lineText, description };
const lineReference = { $ref: '#/components/schemas/Line' };
const lineErrors = {
  ...accessErrors,
  400: error('Invalid request parameters or body'),
  404: error('Line not found or the development preview is disabled'),
  409: error('Duplicate active code, retired record, or active route dependency'),
};
const lineIdParameter = { name: 'lineId', in: 'path', required: true, schema: uuid };
const stopProperties = { name: lineText, latitude: { type: 'number', minimum: -90, maximum: 90 },
  longitude: { type: 'number', minimum: -180, maximum: 180 }, address: description, landmark: description };
const stopReference = { $ref: '#/components/schemas/Stop' };
const stopIdParameter = { name: 'stopId', in: 'path', required: true, schema: uuid };
const stopErrors = { ...accessErrors, 400: error('Invalid request parameters or body'),
  404: error('Stop not found or the development preview is disabled'),
  409: error('Protected location, retired record, or active stop reference') };

export const openApi = {
  openapi: '3.0.3',
  info: { title: 'EV Ferry API', version: '1.0.0' },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Line: object({ id: uuid, ...lineProperties, status: lineStatus,
        retiredAt: { type: 'string', format: 'date-time', nullable: true } }),
      LineListResponse: object({ items: { type: 'array', items: lineReference },
        page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } }),
      CreateLineRequest: { type: 'object', properties: lineProperties, required: ['code', 'name'], additionalProperties: false },
      UpdateLineRequest: { type: 'object', properties: lineProperties, minProperties: 1, additionalProperties: false },
      Stop: object({ id: uuid, ...stopProperties, locationLocked: { type: 'boolean' }, status: lineStatus,
        retiredAt: { type: 'string', format: 'date-time', nullable: true } }),
      StopListResponse: object({ items: { type: 'array', items: stopReference },
        page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } }),
      CreateStopRequest: { type: 'object', properties: stopProperties, required: ['name', 'latitude', 'longitude'], additionalProperties: false },
      UpdateStopRequest: { type: 'object', properties: stopProperties, minProperties: 1, additionalProperties: false },
    },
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
    '/lines': {
      get: {
        tags: ['Lines'], security, summary: 'List lines by code',
        parameters: [
          { name: 'search', in: 'query', description: 'Case-insensitive code or name search', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'retired', 'all'], default: 'active' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { ...lineErrors, 200: { description: 'Paginated lines', content: json({ $ref: '#/components/schemas/LineListResponse' }) } },
      },
      post: {
        tags: ['Lines'], security, summary: 'Create a line',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/CreateLineRequest' }) },
        responses: { ...lineErrors, 413: error('Request exceeds the 16 KB limit'),
          201: { description: 'Line created', content: json(lineReference) } },
      },
    },
    '/lines/{lineId}': {
      get: {
        tags: ['Lines'], security, summary: 'Get a line by ID', parameters: [lineIdParameter],
        responses: { ...lineErrors, 200: { description: 'Line details', content: json(lineReference) } },
      },
      patch: {
        tags: ['Lines'], security, summary: 'Update an active line', parameters: [lineIdParameter],
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/UpdateLineRequest' }) },
        responses: { ...lineErrors, 413: error('Request exceeds the 16 KB limit'),
          200: { description: 'Line updated', content: json(lineReference) } },
      },
      delete: {
        tags: ['Lines'], security, summary: 'Retire a line with no active routes', parameters: [lineIdParameter],
        responses: { ...lineErrors, 204: { description: 'Line retired; history preserved' } },
      },
    },
    '/stops': {
      get: {
        tags: ['Stops'], security, summary: 'List stops by name',
        parameters: [
          { name: 'search', in: 'query', description: 'Case-insensitive name, address or landmark search', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'retired', 'all'], default: 'active' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { ...stopErrors, 200: { description: 'Paginated stops', content: json({ $ref: '#/components/schemas/StopListResponse' }) } },
      },
      post: {
        tags: ['Stops'], security, summary: 'Register a physical stop',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/CreateStopRequest' }) },
        responses: { ...stopErrors, 413: error('Request exceeds the 16 KB limit'),
          201: { description: 'Stop created', content: json(stopReference) } },
      },
    },
    '/stops/{stopId}': {
      get: {
        tags: ['Stops'], security, summary: 'Get a stop by ID', parameters: [stopIdParameter],
        responses: { ...stopErrors, 200: { description: 'Stop details', content: json(stopReference) } },
      },
      patch: {
        tags: ['Stops'], security, summary: 'Update a stop; coordinates cannot change after reference', parameters: [stopIdParameter],
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/UpdateStopRequest' }) },
        responses: { ...stopErrors, 413: error('Request exceeds the 16 KB limit'),
          200: { description: 'Stop updated', content: json(stopReference) } },
      },
      delete: {
        tags: ['Stops'], security, summary: 'Retire a stop with no active references', parameters: [stopIdParameter],
        responses: { ...stopErrors, 204: { description: 'Stop retired; history preserved' } },
      },
    },
  },
};
