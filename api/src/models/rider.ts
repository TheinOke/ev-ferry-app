export interface RiderDirectoryQuery {
  search: string;
  bookingAccess?: 'allowed' | 'restricted' | 'inactive';
  phoneVerified?: boolean;
  registeredFrom?: string;
  registeredTo?: string;
  page: number;
  pageSize: number;
}

export interface RiderRestriction {
  id: string;
  reason: string;
  startsAt: string;
  expiresAt: string | null;
}

export interface RiderProfile {
  id: string;
  accountId: string;
  fullName: string;
  phone: string | null;
  phoneVerified: boolean;
  registeredAt: string;
  accountStatus: 'active' | 'inactive';
  bookingAccess: 'allowed' | 'restricted' | 'inactive';
  activeRestriction: RiderRestriction | null;
}

export type RiderIdentityPurpose = 'register_rider' | 'change_rider_phone';
export interface RiderChallengeInput {
  purpose: RiderIdentityPurpose;
  phone?: string;
  fullName?: string;
  riderId?: string;
  previous?: string;
  companyId?: string;
  membershipId?: string;
}
export interface RiderChallenge {
  id?: string;
  phone?: string;
  expiresAt?: string;
  status: string;
}
