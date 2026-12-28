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
const riderText = { type:'string', minLength:1 };
const riderDate = { type:'string', format:'date-time' };
const riderRestriction = object({ id:uuid, reason:riderText, startsAt:riderDate, expiresAt:{ ...riderDate, nullable:true } });
const riderProfile = object({ id:uuid, accountId:uuid, fullName:riderText, phone:{...phone,nullable:true},
  phoneVerified:{type:'boolean'},registeredAt:riderDate,accountStatus:{type:'string',enum:['active','inactive']},
  bookingAccess:{type:'string',enum:['allowed','restricted','inactive']},activeRestriction:{...riderRestriction,nullable:true} });
const riderChallenge = { type:'object', properties:{id:uuid,purpose:{type:'string'},status:{type:'string'},expiresAt:riderDate,phone,fullName:riderText} };
const riderVerification = object({riderId:uuid,status:{type:'string'}});
const riderRegistrationInput = object({fullName:riderText,phone});
const riderPage = object({items:{type:'array',items:riderProfile},page:{type:'integer'},pageSize:{type:'integer'},total:{type:'integer'}});
const riderErrors = { ...accessErrors, 400:error('Invalid rider request'), 404:error('Rider or request not found'),
  409:error('Rider or identity state conflict'),429:error('Too many verification requests') };
const riderBody = (schema:object) => ({required:true,content:json(schema)});
const riderResponse = (schema:object,status=200) => ({...riderErrors,[status]:{description:'Successful rider request',content:json(schema)}});
const riderPathId = (name:string) => ({name,in:'path',required:true,schema:uuid});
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
const busProperties = { fleetNumber: lineText, seatCapacity: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  registrationNumber: description, model: description, available: { type: 'boolean' } };
const busReference = { $ref: '#/components/schemas/Bus' };
const busIdParameter = { name: 'busId', in: 'path', required: true, schema: uuid };
const busErrors = { ...accessErrors, 400: error('Invalid request parameters or body'),
  404: error('Bus not found or the development preview is disabled'),
  409: error('Duplicate fleet number, retired record, locked capacity, or active bus assignment') };

const driverProperties = {
  fullName: lineText, licenseNumber: description,
  available: { type: 'boolean' },
};
const driverReference = { $ref: '#/components/schemas/Driver' };
const driverIdParameter = { name: 'driverId', in: 'path', required: true, schema: uuid };
const driverErrors = { ...accessErrors, 400: error('Invalid request parameters or body'),
  404: error('Driver not found or the development preview is disabled'),
  409: error('Duplicate phone, retired driver, or protected assignment') };
const serviceType = { type: 'string', enum: ['morning', 'evening', 'off_peak'] };
const routeStopInput = object({ stopId: uuid, position: { type: 'integer', minimum: 1 } });
const routeStop = object({ id: uuid, stopId: uuid, position: { type: 'integer' }, name: lineText,
  latitude: { type: 'number' }, longitude: { type: 'number' } });
const windowTime = { type: 'string', pattern: '^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$', description: 'Yangon local clock time' };
const windowInput = { startsAt: { ...windowTime, example: '07:00' }, endsAt: { ...windowTime, example: '09:00',
  description: 'End time. Earlier than start means the following day; start and end must differ.' } };
const windowOutput = { startsAt: { ...windowInput.startsAt, nullable: true }, endsAt: { ...windowInput.endsAt, nullable: true } };
const routeInput = { lineId: uuid, name: lineText, serviceType, ...windowInput, description,
  stops: { type: 'array', minItems: 2, items: routeStopInput } };
const stopTime = object({ routeStopId: uuid, scheduledTime: { type: 'string', example: '07:30:00',
  description: 'Local Yangon time within the route version service window. For overnight service use 24:00–47:59 for the next day.' } });
const timetableInput = { routeId: uuid, routeVersionId: uuid, busId: uuid, driverId: uuid,
  weekdays: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'integer', minimum: 1, maximum: 7 } },
  stopTimes: { type: 'array', minItems: 2, items: stopTime } };
const { routeId: _routeId, ...timetableUpdate } = timetableInput;
const departureStatus = { type: 'string', enum: ['draft','published','running','completed','cancelled'] };
const nullableUuid = { ...uuid, nullable: true };
const date = { type: 'string', format: 'date' };
const dateTime = { type: 'string', format: 'date-time' };
const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const queryParam = (name: string, schema: object, description?: string) => ({ name, in: 'query', schema, description });
const pathId = (name: string) => ({ name, in: 'path', required: true, schema: uuid });
const enrollmentStatus={type:'string',enum:['active','upcoming','ended','cancelled']};
const onboardingStatus={type:'string',enum:['pending_verification','linked','account_unavailable']};
const rosterInput=object({employeeName:lineText,startsOn:date,lastServiceDay:{...date,nullable:true}});
const rosterMember=object({membershipId:uuid,companyId:uuid,companyName:lineText,riderId:nullableUuid,employeeName:lineText,phone,
 startsOn:date,lastServiceDay:{...date,nullable:true},enrollmentStatus,onboardingStatus,registeredAt:{...dateTime,nullable:true},
 linkedAt:{...dateTime,nullable:true},offPeakApproved:{type:'boolean'},companyRetired:{type:'boolean'},cancelledAt:{...dateTime,nullable:true}});
const rosterList=object({items:{type:'array',items:rosterMember},total:{type:'integer'},page:{type:'integer'},pageSize:{type:'integer'},
 summary:object({active:{type:'integer'},pending:{type:'integer'},upcoming:{type:'integer'},ended:{type:'integer'}})});
const rosterParams=[pathId('companyId'),pathId('membershipId')];
const commuteKindSchema={type:'string',enum:['morning','evening']};
const ferryAssignmentInput={serviceWindowId:uuid,pickupStopId:uuid,dropoffStopId:uuid,startsOn:date,lastServiceDay:{...date,nullable:true}};
const ferryAssignment=object({assignmentId:uuid,membershipId:uuid,companyId:uuid,employeeName:lineText,kind:commuteKindSchema,
 serviceWindowId:uuid,lineId:uuid,lineName:lineText,windowStartsAt:{type:'string',nullable:true},windowEndsAt:{type:'string',nullable:true},
 pickupStopId:uuid,pickupName:lineText,dropoffStopId:uuid,dropoffName:lineText,startsOn:date,lastServiceDay:{...date,nullable:true},
 assignmentStatus:{type:'string',enum:['active','upcoming','ended','cancelled']},onboardingStatus,
 serviceReviewRequired:{type:'boolean'},compatibleVersionIds:{type:'array',items:uuid},createdAt:{...dateTime,nullable:true},cancelledAt:{...dateTime,nullable:true}});
const ferryAssignmentParams=[pathId('companyId'),pathId('assignmentId')];
const assignmentOption=object({serviceWindowId:uuid,lineId:uuid,lineCode:lineText,lineName:lineText,kind:commuteKindSchema,
 startsAt:{type:'string',nullable:true},endsAt:{type:'string',nullable:true},versions:{type:'array',items:object({id:uuid,version:{type:'integer'},name:lineText,
 startsAt:{type:'string',nullable:true},endsAt:{type:'string',nullable:true},stops:{type:'array',items:object({stopId:uuid,name:lineText,position:{type:'integer'},retired:{type:'boolean'}})}})}});
const ferryAssignmentDirectory=object({items:{type:'array',items:object({...rosterMember.properties,morning:{...ferryAssignment,nullable:true},evening:{...ferryAssignment,nullable:true}})},
 total:{type:'integer'},page:{type:'integer'},pageSize:{type:'integer'},serviceDate:date,summary:object({morning:{type:'integer'},evening:{type:'integer'},missing:{type:'integer'}})});
const rosterPreview=object({assignments:{type:'integer'},bookings:{type:'array',items:object({id:uuid,departureId:uuid,serviceDate:date,status:lineText})},
 offers:{type:'array',items:object({id:uuid,bookingId:uuid,departureId:uuid,serviceDate:date})}});
const rosterHistory={type:'array',items:object({id:uuid,eventType:lineText,actorName:lineText,occurredAt:dateTime,reason:{...lineText,nullable:true},
 previousEffective:{...lineText,nullable:true},newEffective:{...lineText,nullable:true},changeSummary:{type:'object',nullable:true}})};
const companyParam = queryParam('companyId', uuid, 'Required for Company HR; scoped to assigned company');
const pagingParams = [queryParam('search', {type:'string'}),queryParam('page',{type:'integer',minimum:1,default:1}),
  queryParam('pageSize',{type:'integer',minimum:1,maximum:100,default:25}),companyParam];
const lifecycleParam = queryParam('status',{type:'string',enum:['active','retired','all'],default:'active'});
const scheduleErrors = { ...accessErrors, 400: error('Invalid request'), 404: error('Record not found'),
  409: error('Assignment conflict, protected dependency, unconfigured service window, stop time outside window, or inactive resource'), 413: error('Request exceeds 64 KB') };
const scheduleResponse = (name: string, label: string, code = 200) =>
  ({ ...scheduleErrors, [code]: { description: label, content: json(ref(name)) } });
const scheduleBody = (name: string) => ({ required: true, content: json(ref(name)) });
const scheduleRequest = (properties: Record<string, object>, required: string[] = []) =>
  ({ type:'object', properties, required, additionalProperties:false });
const listSchema = (name: string) => object({items:{type:'array',items:ref(name)},page:{type:'integer'},pageSize:{type:'integer'},total:{type:'integer'}});
const retiredResponse = { ...scheduleErrors, 204:{description:'Retired; historical records preserved'} };
const staffRole = { type:'string',enum:['root_admin','dispatcher','company_hr','rider_support'] };
const userRole = { type:'string',enum:['root_admin','dispatcher','company_hr','rider_support','driver','rider'] };
const userStatus = { type:'string',enum:['active','inactive','retired'] };
const userAccessInput = {
  staffRoles:{type:'array',uniqueItems:true,items:staffRole},
  companyIds:{type:'array',uniqueItems:true,items:uuid,description:'At least one active company is required when Company HR is selected'},
};
const userErrors = { ...accessErrors,400:error('Invalid user request'),404:error('User not found'),
  409:error('Duplicate phone, protected Root account, active assignments or bookings, or retired account'),413:error('Request exceeds 16 KB') };
const userResponse = (name:string, label:string, code=200) =>
  ({...userErrors,[code]:{description:label,content:json(ref(name))}});
const userParams = [queryParam('search',{type:'string'}),queryParam('role',userRole),
  queryParam('companyId',uuid,'Filter by assigned Company HR company'),
  queryParam('status',{type:'string',enum:['active','inactive','retired','all'],default:'all'}),
  queryParam('page',{type:'integer',minimum:1,default:1}),queryParam('pageSize',{type:'integer',minimum:1,maximum:100,default:25})];
export const openApi = {
  openapi: '3.0.3',
  info: { title: 'EV Ferry API', version: '1.0.0' },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      AuditEvent: object({id:uuid,actorAccountId:uuid,actorName:{type:'string',nullable:true},resource:lineText,
        operation:{type:'string'},recordId:{type:'string'},occurredAt:dateTime}),
      AuditEventListResponse:listSchema('AuditEvent'),
      AuditResources:object({resources:{type:'array',items:{type:'string'}}}),
      ManagedCompany: object({id:uuid,code:lineText,name:lineText,status:lineStatus,createdAt:dateTime,
        retiredAt:{...dateTime,nullable:true},activeHrCount:{type:'integer'},enrolledRiderCount:{type:'integer'},pendingRegistrationCount:{type:'integer'}}),
      CompanyListResponse: listSchema('ManagedCompany'),
      CompanyDetails: {allOf:[ref('ManagedCompany'),object({
        currentBillingAgreement:{...object({agreementId:uuid,monthlyFeeMmk:{type:'string'},effectiveFrom:date,effectiveUntil:{...date,nullable:true}}),nullable:true},
        retirementBlockers:object({currentOrFutureMemberships:{type:'integer'},confirmedSponsoredBookings:{type:'integer'},activeCoveredRides:{type:'integer'}})
      })]},
      CreateCompanyRequest:scheduleRequest({code:lineText,name:lineText},['code','name']),
      UpdateCompanyRequest:{...scheduleRequest({code:lineText,name:lineText}),minProperties:1},
      RoleDefinition: object({role:userRole,name:lineText,description:lineText,assignable:{type:'boolean'}}),
      RoleListResponse: object({items:{type:'array',items:ref('RoleDefinition')}}),
      User: object({id:uuid,fullName:lineText,phone:{...phone,nullable:true},phoneVerified:{type:'boolean'},
        roles:{type:'array',items:userRole},staffRoles:{type:'array',items:staffRole},
        companyAccess:object({all:{type:'boolean'},companies:{type:'array',items:object({id:uuid,name:lineText})}}),
        status:userStatus,driverId:nullableUuid,riderId:nullableUuid,createdAt:dateTime,disabledAt:{...dateTime,nullable:true},
        retiredAt:{...dateTime,nullable:true},self:{type:'boolean'},deactivationLocked:{type:'boolean'},
        phoneChangeLocked:{type:'boolean'},rootRemovalLocked:{type:'boolean'}}),
      UserListResponse: listSchema('User'),
      CreateUserRequest: scheduleRequest({fullName:lineText,phone,...userAccessInput,
        staffRoles:{...userAccessInput.staffRoles,minItems:1}},['fullName','phone','staffRoles','companyIds']),
      UpdateUserRequest: scheduleRequest({fullName:lineText},['fullName']),
      ChangeUserPhoneRequest: scheduleRequest({phone},['phone']),
      UpdateUserAccessRequest: scheduleRequest(userAccessInput,['staffRoles','companyIds']),
      UpdateUserStatusRequest: scheduleRequest({status:{type:'string',enum:['active','inactive']}},['status']),
      Route: object({id:uuid,routeVersionId:uuid,version:{type:'integer'},lineId:uuid,lineName:lineText,
        name:lineText,serviceType,...windowOutput,description,stops:{type:'array',items:routeStop},latest:{type:'boolean'},
        retirementLocked:{type:'boolean'},status:lineStatus,retiredAt:{...dateTime,nullable:true}}),
      RouteListResponse: listSchema('Route'),
      RouteVersionsResponse: object({items:{type:'array',items:ref('Route')}}),
      CreateRouteRequest: scheduleRequest(routeInput,['lineId','name','serviceType','startsAt','endsAt','stops']),
      UpdateRouteRequest: {...scheduleRequest(routeInput),minProperties:1},
      WeeklyTimetable: object({...timetableInput,...windowOutput,id:uuid,routeVersion:{type:'integer'},routeName:lineText,
        needsReview:{type:'boolean'},retirementLocked:{type:'boolean'},status:lineStatus,retiredAt:{...dateTime,nullable:true}}),
      WeeklyTimetableListResponse: listSchema('WeeklyTimetable'),
      CreateWeeklyTimetableRequest: scheduleRequest(timetableInput,['routeId','busId','driverId','weekdays','stopTimes']),
      UpdateWeeklyTimetableRequest: {...scheduleRequest(timetableUpdate),minProperties:1},
      GenerateDeparturesRequest: scheduleRequest({startDate:date,endDate:date},['startDate','endDate']),
      GenerateDeparturesResponse: object({generated:{type:'integer'},existing:{type:'integer'},skipped:{type:'integer'},
        results:{type:'array',items:{oneOf:[
          object({date,status:{type:'string',enum:['generated','existing']},departureId:uuid}),
          object({date,status:{type:'string',enum:['skipped']},reason:lineText})]}}}),
      Departure: object({id:uuid,timetableId:nullableUuid,routeId:uuid,routeVersionId:uuid,routeVersion:{type:'integer'},routeName:lineText,...windowOutput,
        serviceDate:date,scheduledStartAt:dateTime,scheduledEndAt:dateTime,status:departureStatus,busId:nullableUuid,driverId:nullableUuid,
        stops:{type:'array',items:object({id:uuid,stopId:uuid,name:lineText,position:{type:'integer'},scheduledAt:dateTime})}}),
      DepartureListResponse: listSchema('Departure'),
      ReassignDepartureRequest: scheduleRequest({busId:uuid,driverId:uuid},['busId','driverId']),
      PublishDepartureRequest: scheduleRequest({regularSeats:{type:'integer',minimum:0,default:0}}),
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
      Bus: object({ id: uuid, ...busProperties, capacityLocked: { type: 'boolean', description: 'A current assignment prevents capacity changes' },
        status: lineStatus, retiredAt: { type: 'string', format: 'date-time', nullable: true } }),
      BusListResponse: object({ items: { type: 'array', items: busReference },
        page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } }),
      CreateBusRequest: { type: 'object', properties: { ...busProperties, available: { type: 'boolean', default: true } },
        required: ['fleetNumber', 'seatCapacity'], additionalProperties: false },
      UpdateBusRequest: { type: 'object', properties: busProperties, minProperties: 1, additionalProperties: false },
      Driver: object({ id: uuid, accountId: uuid, ...driverProperties, phone: { ...phone, nullable: true },
        retirementLocked: { type: 'boolean', description: 'Active departure or weekly timetable prevents retirement' },
        runningAssignmentLocked: { type: 'boolean', description: 'Running departure prevents marking unavailable or changing phone' },
        phoneChangeAllowed: { type: 'boolean', description: 'Current role permits changing the linked account phone' },
        status: lineStatus, retiredAt: { type: 'string', format: 'date-time', nullable: true } }),
      DriverListResponse: object({ items: { type: 'array', items: driverReference },
        page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } }),
      CreateDriverRequest: { type: 'object', properties: { ...driverProperties, phone, available: { type: 'boolean', default: true } },
        required: ['fullName', 'phone'], additionalProperties: false },
      UpdateDriverRequest: { type: 'object', properties: driverProperties, minProperties: 1, additionalProperties: false },
      ChangeDriverPhoneRequest: { ...object({ phone }), additionalProperties: false },
    },
  },
  paths: {
    '/roles': {
      get:{tags:['Users & Roles'],security,summary:'List fixed roles and management permissions (Root only)',responses:userResponse('RoleListResponse','Role definitions')},
    },
    '/audit-logs': {
      get:{tags:['Audit Log'],security,summary:'List administrative events (Root only)',
        parameters:[...pagingParams.filter(parameter=>parameter.name!=='companyId'),queryParam('resource',{type:'string'}),
          queryParam('operation',{type:'string',enum:['INSERT','UPDATE','DELETE']}),queryParam('actorId',uuid),
          queryParam('from',date,'Yangon calendar date'),queryParam('to',date,'Inclusive Yangon calendar date')],
        responses:{...accessErrors,400:error('Invalid audit filters'),200:{description:'Paginated audit events',content:json(ref('AuditEventListResponse'))}}},
    },
    '/audit-logs/resources': {
      get:{tags:['Audit Log'],security,summary:'List audited resources (Root only)',
        responses:{...accessErrors,200:{description:'Audited resources',content:json(ref('AuditResources'))}}},
    },
    '/audit-logs/{auditId}': {
      get:{tags:['Audit Log'],security,summary:'Get an audit event (Root only)',parameters:[pathId('auditId')],
        responses:{...accessErrors,400:error('Invalid audit ID'),404:error('Audit event not found'),
          200:{description:'Audit event',content:json(ref('AuditEvent'))}}},
    },
    '/companies': {
      get:{tags:['Companies'],security,summary:'List companies and enrollment counts (Root only)',
        parameters:[...pagingParams.filter(parameter=>parameter.name!=='companyId'),lifecycleParam],
        responses:{...accessErrors,400:error('Invalid company query'),200:{description:'Paginated companies',content:json(ref('CompanyListResponse'))}}},
      post:{tags:['Companies'],security,summary:'Create company (Root only)',requestBody:scheduleBody('CreateCompanyRequest'),
        responses:{...accessErrors,400:error('Invalid company request'),409:error('Company code already exists'),
          201:{description:'Company created',content:json(ref('ManagedCompany'))}}},
    },
    '/companies/{companyId}': {
      get:{tags:['Companies'],security,summary:'View company and read-only billing agreement (Root only)',parameters:[pathId('companyId')],
        responses:{...accessErrors,400:error('Invalid company ID'),404:error('Company not found'),
          200:{description:'Company details',content:json(ref('CompanyDetails'))}}},
      patch:{tags:['Companies'],security,summary:'Update active company (Root only)',parameters:[pathId('companyId')],requestBody:scheduleBody('UpdateCompanyRequest'),
        responses:{...accessErrors,400:error('Invalid company request'),404:error('Company not found'),409:error('Duplicate code or retired company'),
          200:{description:'Company updated',content:json(ref('ManagedCompany'))}}},
      delete:{tags:['Companies'],security,summary:'Retire a company after resolving active ferry obligations (Root only)',parameters:[pathId('companyId')],
        responses:{...accessErrors,400:error('Invalid company ID'),404:error('Company not found'),409:error('Active ferry obligations'),
          204:{description:'Company retired; history preserved'}}},
    },
    '/users': {
      get:{tags:['Users & Roles'],security,summary:'List all accounts (Root only)',parameters:userParams,responses:userResponse('UserListResponse','Paginated accounts')},
      post:{tags:['Users & Roles'],security,summary:'Create a staff account with roles and company assignments (Root only)',requestBody:scheduleBody('CreateUserRequest'),responses:userResponse('User','Staff account created',201)},
    },
    '/users/{userId}': {
      get:{tags:['Users & Roles'],security,summary:'View user details (Root only)',parameters:[pathId('userId')],responses:userResponse('User','Account details')},
      patch:{tags:['Users & Roles'],security,summary:'Change user display name (Root only)',parameters:[pathId('userId')],requestBody:scheduleBody('UpdateUserRequest'),responses:userResponse('User','Account updated')},
    },
    '/users/{userId}/phone': {
      patch:{tags:['Users & Roles'],security,summary:'Change account phone and revoke sessions (Root only)',description:'Resets phone verification and outstanding OTPs. Running driver departures require replacement first.',parameters:[pathId('userId')],requestBody:scheduleBody('ChangeUserPhoneRequest'),responses:userResponse('User','Phone changed')},
    },
    '/users/{userId}/access': {
      put:{tags:['Users & Roles'],security,summary:'Replace staff roles and company assignments (Root only)',description:'Effective permission changes revoke all sessions. Driver and Rider roles are derived from linked profiles. Self-removal of Root access is forbidden.',parameters:[pathId('userId')],requestBody:scheduleBody('UpdateUserAccessRequest'),responses:userResponse('User','Permissions updated')},
    },
    '/users/{userId}/status': {
      patch:{tags:['Users & Roles'],security,summary:'Deactivate or reactivate an account (Root only)',description:'Deactivation requires drivers to resolve active assignments and riders to resolve active bookings. Root cannot deactivate their own account.',parameters:[pathId('userId')],requestBody:scheduleBody('UpdateUserStatusRequest'),responses:userResponse('User','Account status updated')},
    },
    '/users/{userId}/revoke-sessions': {
      post:{tags:['Users & Roles'],security,summary:'Revoke every access token and outstanding OTP for an account (Root only)',parameters:[pathId('userId')],responses:{...userErrors,204:{description:'All account sessions revoked'}}},
    },
    '/routes': {
      get:{tags:['Routes'],security,summary:'List latest route versions',parameters:[...pagingParams,lifecycleParam,queryParam('lineId',uuid),queryParam('serviceType',serviceType)],responses:scheduleResponse('RouteListResponse','Paginated routes')},
      post:{tags:['Routes'],security,summary:'Create a route with ordered stops and configurable service hours',description:'Overlapping service windows are allowed. An end time earlier than the start means overnight service.',requestBody:scheduleBody('CreateRouteRequest'),responses:scheduleResponse('Route','Route created',201)},
    },
    '/routes/{routeId}': {
      get:{tags:['Routes'],security,summary:'View the latest route version',parameters:[pathId('routeId'),companyParam],responses:scheduleResponse('Route','Route details')},
      patch:{tags:['Routes'],security,summary:'Create a new version for changed route details, stops or hours',description:'Line and service type identify the route. Existing departures and timetables retain their reviewed route version and service window.',parameters:[pathId('routeId')],requestBody:scheduleBody('UpdateRouteRequest'),responses:scheduleResponse('Route','Latest route version')},
      delete:{tags:['Routes'],security,summary:'Retire a route after resolving active dependencies',parameters:[pathId('routeId')],responses:retiredResponse},
    },
    '/routes/{routeId}/versions': {
      get:{tags:['Routes'],security,summary:'List preserved route versions',parameters:[pathId('routeId'),companyParam],responses:scheduleResponse('RouteVersionsResponse','Version history')},
    },
    '/routes/{routeId}/versions/{versionId}': {
      delete:{tags:['Routes'],security,summary:'Retire a superseded route version after resolving its active dependencies',parameters:[pathId('routeId'),pathId('versionId')],responses:retiredResponse},
    },
    '/weekly-timetables': {
      get:{tags:['Weekly Timetables'],security,summary:'List weekly timetables',parameters:[...pagingParams,lifecycleParam,queryParam('routeId',uuid)],responses:scheduleResponse('WeeklyTimetableListResponse','Paginated timetables')},
      post:{tags:['Weekly Timetables'],security,summary:'Create a timetable with reviewed stop times and available assets',requestBody:scheduleBody('CreateWeeklyTimetableRequest'),responses:scheduleResponse('WeeklyTimetable','Timetable created',201)},
    },
    '/weekly-timetables/{timetableId}': {
      get:{tags:['Weekly Timetables'],security,summary:'View a weekly timetable',parameters:[pathId('timetableId'),companyParam],responses:scheduleResponse('WeeklyTimetable','Timetable details')},
      patch:{tags:['Weekly Timetables'],security,summary:'Update default assignments, days or reviewed route version',description:'Switching route version requires complete reviewed stop times. Existing dated departures are preserved.',parameters:[pathId('timetableId')],requestBody:scheduleBody('UpdateWeeklyTimetableRequest'),responses:scheduleResponse('WeeklyTimetable','Timetable updated')},
      delete:{tags:['Weekly Timetables'],security,summary:'Retire timetable after resolving active departures',parameters:[pathId('timetableId')],responses:retiredResponse},
    },
    '/weekly-timetables/{timetableId}/generate': {
      post:{tags:['Weekly Timetables'],security,summary:'Generate draft departures for a selected date range',description:'Existing dates and conflicts are reported; valid operating dates are generated. Maximum 366 calendar days.',parameters:[pathId('timetableId')],requestBody:scheduleBody('GenerateDeparturesRequest'),responses:scheduleResponse('GenerateDeparturesResponse','Per-date generation summary')},
    },
    '/departures': {
      get:{tags:['Departures'],security,summary:'List dated departures within account access',parameters:[...pagingParams,queryParam('status',{type:'string',enum:['draft','published','running','completed','cancelled','all']}),queryParam('routeId',uuid),queryParam('timetableId',uuid),queryParam('startDate',date),queryParam('endDate',date)],responses:scheduleResponse('DepartureListResponse','Paginated departures')},
    },
    '/departures/{departureId}': {
      get:{tags:['Departures'],security,summary:'View departure and stop times',parameters:[pathId('departureId'),companyParam],responses:scheduleResponse('Departure','Departure details')},
    },
    '/departures/{departureId}/assignment': {
      patch:{tags:['Departures'],security,summary:'Reassign an individual dated departure',parameters:[pathId('departureId')],requestBody:scheduleBody('ReassignDepartureRequest'),responses:scheduleResponse('Departure','Departure reassigned')},
    },
    '/departures/{departureId}/cancel': {
      post:{tags:['Departures'],security,summary:'Cancel an unstarted departure and release its assignment',parameters:[pathId('departureId')],responses:scheduleResponse('Departure','Departure cancelled')},
    },
    '/departures/{departureId}/publish': {
      post:{tags:['Departures'],security,summary:'Publish a draft departure',parameters:[pathId('departureId')],requestBody:scheduleBody('PublishDepartureRequest'),responses:scheduleResponse('Departure','Departure published')},
    },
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
    '/companies/{companyId}/assignments': {
      get:{tags:['Ferry Assignments'],security,summary:'Company assignment directory by service date',parameters:[pathId('companyId'),
        queryParam('serviceDate',date),queryParam('search',{type:'string'}),queryParam('lineId',uuid),queryParam('assignmentStatus',{type:'string',enum:['assigned','morning_unassigned','evening_unassigned','unassigned']}),
        queryParam('onboardingStatus',onboardingStatus),queryParam('page',{type:'integer',minimum:1}),queryParam('pageSize',{type:'integer',minimum:1,maximum:100})],responses:riderResponse(ferryAssignmentDirectory)},
      post:{tags:['Ferry Assignments'],security,summary:'Assign employee to a morning or evening service window',parameters:[pathId('companyId')],
        requestBody:riderBody(object({membershipId:uuid,...ferryAssignmentInput})),responses:riderResponse(ferryAssignment,201)},
    },
    '/companies/{companyId}/assignments/options': {
      get:{tags:['Ferry Assignments'],security,summary:'Read available commute windows and ordered route versions',parameters:[pathId('companyId'),{...queryParam('kind',commuteKindSchema),required:true},queryParam('lineId',uuid)],
        responses:riderResponse(object({items:{type:'array',items:assignmentOption}}))},
    },
    '/companies/{companyId}/assignments/compatible-departures': {
      get:{tags:['Ferry Assignments'],security,summary:'Preview compatible published and running departures',parameters:[pathId('companyId'),
        ...['serviceWindowId','pickupStopId','dropoffStopId'].map(name=>({...queryParam(name,uuid),required:true})),queryParam('serviceDate',date)],
        responses:riderResponse(object({items:{type:'array',items:object({departureId:uuid,serviceDate:date,pickupAt:dateTime,dropoffAt:dateTime,ferrySeatLimit:{type:'integer'}})},
          planned:{type:'array',items:object({timetableId:uuid,routeVersionId:uuid,serviceDate:date,pickupAt:dateTime,dropoffAt:dateTime})}}))},
    },
    '/companies/{companyId}/assignments/members/{membershipId}': {
      get:{tags:['Ferry Assignments'],security,summary:'Read employee assignment history',parameters:rosterParams,responses:riderResponse(object({member:rosterMember,assignments:{type:'array',items:ferryAssignment}}))},
    },
    '/companies/{companyId}/assignments/{assignmentId}': {
      get:{tags:['Ferry Assignments'],security,summary:'Read company assignment detail',parameters:ferryAssignmentParams,responses:riderResponse(ferryAssignment)},
    },
    '/companies/{companyId}/assignments/{assignmentId}/history': {
      get:{tags:['Ferry Assignments'],security,summary:'Read assignment events and replacement links',parameters:ferryAssignmentParams,
        responses:riderResponse({type:'array',items:object({id:uuid,assignmentId:uuid,relatedAssignmentId:nullableUuid,eventType:lineText,actorName:lineText,occurredAt:dateTime,reason:{...lineText,nullable:true},
          previousEffective:{...lineText,nullable:true},newEffective:{...lineText,nullable:true},changeSummary:{type:'object',nullable:true}})})},
    },
    '/companies/{companyId}/assignments/{assignmentId}/change-preview': {
      get:{tags:['Ferry Assignments'],security,summary:'Preview historical use and other assignment periods',parameters:[...ferryAssignmentParams,{...queryParam('effectiveOn',date),required:true}],
        responses:riderResponse(object({hasHistoricalUse:{type:'boolean'},otherPeriods:{type:'array',items:ferryAssignment}}))},
    },
    '/companies/{companyId}/assignments/{assignmentId}/replace': {
      post:{tags:['Ferry Assignments'],security,summary:'Replace assignment effective on a service date',parameters:ferryAssignmentParams,
        requestBody:riderBody(object({serviceWindowId:uuid,pickupStopId:uuid,dropoffStopId:uuid,effectiveOn:date,lastServiceDay:{...date,nullable:true},reason:lineText})),responses:riderResponse(ferryAssignment,201)},
    },
    '/companies/{companyId}/assignments/{assignmentId}/end': {
      post:{tags:['Ferry Assignments'],security,summary:'End effective assignment range',parameters:ferryAssignmentParams,requestBody:riderBody(object({firstIneligibleDate:date,reason:lineText})),responses:riderResponse(ferryAssignment)},
    },
    '/companies/{companyId}/assignments/{assignmentId}/cancel': {
      post:{tags:['Ferry Assignments'],security,summary:'Cancel unused assignment',parameters:ferryAssignmentParams,requestBody:riderBody(object({reason:lineText})),responses:riderResponse(ferryAssignment)},
    },
    '/rider/ferry-assignments': {
      get:{tags:['Rider authentication'],security,summary:'Read own current and upcoming ferry assignments',responses:riderResponse(object({items:{type:'array',items:ferryAssignment}}))},
    },
    '/companies/{companyId}/roster': {
      get:{tags:['Company Rider Roster'],security,summary:'Read assigned company roster',parameters:[pathId('companyId'),queryParam('search',{type:'string'}),
        queryParam('enrollmentStatus',enrollmentStatus),queryParam('onboardingStatus',onboardingStatus),queryParam('effectiveOn',date),queryParam('page',{type:'integer',minimum:1}),queryParam('pageSize',{type:'integer',minimum:1,maximum:100})],responses:riderResponse(rosterList)},
      post:{tags:['Company Rider Roster'],security,summary:'Register employee enrollment',parameters:[pathId('companyId')],
        requestBody:riderBody(object({...rosterInput.properties,phone})),responses:riderResponse(rosterMember,201)},
    },
    '/companies/{companyId}/roster/batch': {
      post:{tags:['Company Rider Roster'],security,summary:'Register up to 200 employees from an Excel preview',parameters:[pathId('companyId')],
        requestBody:riderBody(object({rows:{type:'array',minItems:1,maxItems:200,items:object({...rosterInput.properties,phone,rowNumber:{type:'integer',minimum:2}})}})),
        responses:riderResponse(object({items:{type:'array',items:{type:'object',properties:{rowNumber:{type:'integer'},status:{type:'string',enum:['registered','failed']},membershipId:uuid,error:{type:'string'},code:{type:'string'}}}},registered:{type:'integer'},failed:{type:'integer'}}))},
    },
    '/companies/{companyId}/roster/{membershipId}': {
      get:{tags:['Company Rider Roster'],security,summary:'Read employee enrollment',parameters:rosterParams,responses:riderResponse(rosterMember)},
      patch:{tags:['Company Rider Roster'],security,summary:'Edit company-specific employee and eligible dates',parameters:rosterParams,requestBody:riderBody(rosterInput),responses:riderResponse(rosterMember)},
    },
    '/companies/{companyId}/roster/{membershipId}/history': {
      get:{tags:['Company Rider Roster'],security,summary:'Read company enrollment history',parameters:rosterParams,responses:riderResponse(rosterHistory)},
    },
    '/companies/{companyId}/roster/{membershipId}/pending-phone': {
      patch:{tags:['Company Rider Roster'],security,summary:'Correct an unlinked enrollment phone',parameters:rosterParams,requestBody:riderBody(object({phone,reason:lineText})),responses:riderResponse(rosterMember)},
    },
    '/companies/{companyId}/roster/{membershipId}/phone-change': {
      post:{tags:['Company Rider Roster'],security,summary:'Initiate verified linked employee phone change',parameters:rosterParams,requestBody:riderBody(object({newPhone:phone})),responses:riderResponse(riderChallenge,201)},
    },
    '/companies/{companyId}/roster/identity-challenges/{challengeId}': {
      get:{tags:['Company Rider Roster'],security,summary:'Read scoped verification status',parameters:[pathId('companyId'),pathId('challengeId')],responses:riderResponse(riderChallenge)},
    },
    '/companies/{companyId}/roster/identity-challenges/{challengeId}/resend': {
      post:{tags:['Company Rider Roster'],security,summary:'Resend linked employee phone verification',parameters:[pathId('companyId'),pathId('challengeId')],responses:riderResponse(riderChallenge,201)},
    },
    '/companies/{companyId}/roster/{membershipId}/end-preview': {
      get:{tags:['Company Rider Roster'],security,summary:'Preview affected services before enrollment end',parameters:[...rosterParams,{...queryParam('firstIneligibleDate',date),required:true}],responses:riderResponse(rosterPreview)},
    },
    '/companies/{companyId}/roster/{membershipId}/end': {
      post:{tags:['Company Rider Roster'],security,summary:'End company enrollment',parameters:rosterParams,requestBody:riderBody(object({firstIneligibleDate:date,reason:lineText})),responses:riderResponse(rosterMember)},
    },
    '/companies/{companyId}/roster/{membershipId}/cancel': {
      post:{tags:['Company Rider Roster'],security,summary:'Cancel unused enrollment',parameters:rosterParams,requestBody:riderBody(object({reason:lineText})),responses:riderResponse(rosterMember)},
    },
    '/rider/company-enrollments': {
      get:{tags:['Rider authentication'],security,summary:'List own active and upcoming company enrollments',responses:riderResponse(object({items:{type:'array',items:rosterMember}}))},
    },
    '/rider/company-enrollments/claim': {
      post:{tags:['Rider authentication'],security,summary:'Link eligible enrollments to verified rider',responses:riderResponse(object({linkedCount:{type:'integer'},items:{type:'array',items:rosterMember},pendingResolution:{type:'boolean'}}))},
    },
    '/customer-service/riders': {
      get:{tags:['Customer Service'],security,summary:'List regular riders within staff scope',parameters:[
        {name:'search',in:'query',schema:{type:'string'}},
        {name:'bookingAccess',in:'query',schema:{type:'string',enum:['allowed','restricted','inactive']}},
        {name:'phoneVerified',in:'query',schema:{type:'boolean'}},
        {name:'registeredFrom',in:'query',schema:{type:'string',format:'date'},description:'Inclusive Yangon registration date'},
        {name:'registeredTo',in:'query',schema:{type:'string',format:'date'},description:'Inclusive Yangon registration date'},
        {name:'page',in:'query',schema:{type:'integer',minimum:1}},
        {name:'pageSize',in:'query',schema:{type:'integer',minimum:1,maximum:100}}],
        responses:riderResponse(riderPage)},
    },
    '/customer-service/riders/{riderId}': {
      get:{tags:['Customer Service'],security,summary:'Read regular rider profile',parameters:[riderPathId('riderId')],responses:riderResponse(riderProfile)},
      patch:{tags:['Customer Service'],security,summary:'Edit regular rider name',parameters:[riderPathId('riderId')],requestBody:riderBody(object({fullName:riderText})),responses:riderResponse(riderProfile)},
    },
    '/customer-service/riders/{riderId}/restrictions': {
      get:{tags:['Customer Service'],security,summary:'Read restriction history',parameters:[riderPathId('riderId')],
        responses:riderResponse({type:'array',items:{...riderRestriction,properties:{...riderRestriction.properties,status:{type:'string'},createdBy:riderText,liftReason:{...riderText,nullable:true}}}})},
      post:{tags:['Customer Service'],security,summary:'Apply temporary or indefinite booking restriction',parameters:[riderPathId('riderId')],
        requestBody:riderBody(object({reason:riderText,expiresAt:{...riderDate,nullable:true}})),responses:riderResponse(riderProfile,201)},
    },
    '/customer-service/riders/{riderId}/restrictions/{restrictionId}/lift': {
      post:{tags:['Customer Service'],security,summary:'Resolve a booking restriction',parameters:[riderPathId('riderId'),riderPathId('restrictionId')],requestBody:riderBody(object({reason:riderText})),responses:riderResponse(riderProfile)},
    },
    '/customer-service/registrations': {
      get:{tags:['Customer Service'],security,summary:'List assisted registration requests',responses:riderResponse(object({items:{type:'array',items:riderChallenge}}))},
      post:{tags:['Customer Service'],security,summary:'Initiate staff-assisted OTP registration',requestBody:riderBody(riderRegistrationInput),responses:riderResponse(riderChallenge,201)},
    },
    '/customer-service/registrations/{challengeId}/resend': {
      post:{tags:['Customer Service'],security,summary:'Resend an assisted registration verification',parameters:[riderPathId('challengeId')],responses:riderResponse(riderChallenge,201)},
    },
    '/customer-service/identity-challenges/{challengeId}': {
      get:{tags:['Customer Service'],security,summary:'Read current assisted verification status',parameters:[riderPathId('challengeId')],responses:riderResponse(riderChallenge)},
    },
    '/customer-service/riders/{riderId}/phone-change': {
      post:{tags:['Customer Service'],security,summary:'Initiate verified phone change',parameters:[riderPathId('riderId')],requestBody:riderBody(object({newPhone:phone})),responses:riderResponse(riderChallenge,201)},
    },
    '/customer-service/phone-changes/{challengeId}/resend': {
      post:{tags:['Customer Service'],security,summary:'Resend phone change verification',parameters:[riderPathId('challengeId')],responses:riderResponse(riderChallenge,201)},
    },
    '/auth/rider-registration': {
      post:{tags:['Rider authentication'],summary:'Initiate rider self-registration OTP (development preview)',requestBody:riderBody(riderRegistrationInput),responses:riderResponse(riderChallenge,201)},
    },
    '/auth/rider-registration/{challengeId}/resend': {
      post:{tags:['Rider authentication'],summary:'Resend self-registration OTP',parameters:[riderPathId('challengeId')],responses:riderResponse(riderChallenge,201)},
    },
    '/auth/rider-registration/{challengeId}/verify': {
      post:{tags:['Rider authentication'],summary:'Verify registration OTP',parameters:[riderPathId('challengeId')],requestBody:riderBody(object({otp})),responses:riderResponse(riderVerification)},
    },
    '/auth/rider-phone-change/{challengeId}/verify': {
      post:{tags:['Rider authentication'],summary:'Verify new phone ownership and complete change',parameters:[riderPathId('challengeId')],requestBody:riderBody(object({otp})),responses:riderResponse(riderVerification)},
    },
    '/rider/me': {
      get:{tags:['Rider authentication'],security,summary:'Read authenticated passenger profile and booking access',responses:riderResponse(riderProfile)},
    },
    '/auth/customer-service-access': {
      get: {
        tags: ['Access checks'], security,
        summary: 'Check root or Rider Support permissions',
        responses: {
          ...accessErrors,
          200: { description: 'Customer Service access granted', content: json(object({ allowed })) },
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
    '/drivers': {
      get: {
        tags: ['Drivers'], security, summary: 'List drivers by full name',
        parameters: [
          { name: 'search', in: 'query', description: 'Search full name, phone or licence number', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'retired', 'all'], default: 'active' } },
          { name: 'available', in: 'query', description: 'Filter by operational availability', schema: { type: 'boolean' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { ...driverErrors, 200: { description: 'Paginated drivers', content: json({ $ref: '#/components/schemas/DriverListResponse' }) } },
      },
      post: {
        tags: ['Drivers'], security, summary: 'Register a driver and create a linked OTP sign-in account',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/CreateDriverRequest' }) },
        responses: { ...driverErrors, 413: error('Request exceeds the 16 KB limit'),
          201: { description: 'Driver and account created', content: json(driverReference) } },
      },
    },
    '/drivers/{driverId}': {
      get: {
        tags: ['Drivers'], security, summary: 'Get a driver by ID', parameters: [driverIdParameter],
        responses: { ...driverErrors, 200: { description: 'Driver details', content: json(driverReference) } },
      },
      patch: {
        tags: ['Drivers'], security, summary: 'Update driver details and availability', parameters: [driverIdParameter],
        description: 'Unavailable drivers cannot receive new assignments. Replace a driver on running departures before marking them unavailable.',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/UpdateDriverRequest' }) },
        responses: { ...driverErrors, 413: error('Request exceeds the 16 KB limit'),
          200: { description: 'Driver updated', content: json(driverReference) } },
      },
      delete: {
        tags: ['Drivers'], security, summary: 'Retire a driver after reassignment', parameters: [driverIdParameter],
        responses: { ...driverErrors, 204: { description: 'Driver retired; assignment history preserved' } },
      },
    },
    '/drivers/{driverId}/phone': {
      patch: {
        tags: ['Drivers'], security, summary: 'Change a driver phone number and revoke existing sessions', parameters: [driverIdParameter],
        description: 'Resets phone verification, invalidates old OTPs and revokes every existing access token. Replace the driver on running departures first. Accounts with additional roles require Root access.',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/ChangeDriverPhoneRequest' }) },
        responses: { ...driverErrors, 413: error('Request exceeds the 16 KB limit'),
          200: { description: 'Driver phone updated', content: json(driverReference) } },
      },
    },
    '/buses': {
      get: {
        tags: ['Buses'], security, summary: 'List buses by fleet number',
        parameters: [
          { name: 'search', in: 'query', description: 'Case-insensitive fleet number, registration number or model search', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'retired', 'all'], default: 'active' } },
          { name: 'available', in: 'query', description: 'Filter by operational availability', schema: { type: 'boolean' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { ...busErrors, 200: { description: 'Paginated buses', content: json({ $ref: '#/components/schemas/BusListResponse' }) } },
      },
      post: {
        tags: ['Buses'], security, summary: 'Register a physical bus',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/CreateBusRequest' }) },
        responses: { ...busErrors, 413: error('Request exceeds the 16 KB limit'),
          201: { description: 'Bus created', content: json(busReference) } },
      },
    },
    '/buses/{busId}': {
      get: {
        tags: ['Buses'], security, summary: 'Get a bus by ID', parameters: [busIdParameter],
        responses: { ...busErrors, 200: { description: 'Bus details', content: json(busReference) } },
      },
      patch: {
        tags: ['Buses'], security, summary: 'Update a bus; active assignments lock seat capacity', parameters: [busIdParameter],
        description: 'Availability can be changed immediately. Unavailable buses cannot receive new assignments.',
        requestBody: { required: true, content: json({ $ref: '#/components/schemas/UpdateBusRequest' }) },
        responses: { ...busErrors, 413: error('Request exceeds the 16 KB limit'),
          200: { description: 'Bus updated', content: json(busReference) } },
      },
      delete: {
        tags: ['Buses'], security, summary: 'Retire a bus after reassigning active departures and weekly timetables', parameters: [busIdParameter],
        responses: { ...busErrors, 204: { description: 'Bus retired; assignment history preserved' } },
      },
    },
  },
};
