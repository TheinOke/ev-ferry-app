export interface RiderRestriction {
  id: string;
  reason: string;
  startsAt: string;
  expiresAt: string | null;
}
export interface RiderRestrictionHistory extends RiderRestriction {
  status: 'active' | 'expired' | 'lifted';
  createdBy: string;
  liftedBy: string | null;
  liftedAt: string | null;
  liftReason: string | null;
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
export interface RiderList { items: RiderProfile[]; page: number; pageSize: number; total: number }
export interface RiderChallenge {
  id: string;
  fullName: string | null;
  phone: string;
  expiresAt: string;
  status: 'pending' | 'expired' | 'completed' | 'superseded';
  purpose: 'register_rider' | 'change_rider_phone';
  resultRiderId?: string | null;
}
