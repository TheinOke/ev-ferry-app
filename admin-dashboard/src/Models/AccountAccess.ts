export interface AccountAccess {
  sub: string;
  roles: string[];
  companyAccess: { all: boolean; companyIds: string[] };
}

export interface AccessToken {
  accessToken: string;
  expiresIn: number;
}

export interface DashboardSession {
  token: string;
  expiresAt: number;
  access: AccountAccess;
  dispatchAllowed: boolean;
}
