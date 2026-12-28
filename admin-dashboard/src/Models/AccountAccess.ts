/** Defines account access, access token, and dashboard session data contracts. */
/** Describes the signed-in account's roles and company access grants. */
export interface AccountAccess {
  sub: string;
  roles: string[];
  companyAccess: { all: boolean; companyIds: string[] };
}

/** Contains the token and its lifetime returned by OTP verification. */
export interface AccessToken {
  accessToken: string;
  expiresIn: number;
}

/** Contains the token, expiry, account access, and dispatch permission for the dashboard. */
export interface DashboardSession {
  token: string;
  expiresAt: number;
  access: AccountAccess;
  dispatchAllowed: boolean;
  customerServiceAllowed: boolean;
}
