import { createHmac, randomInt, randomUUID } from 'node:crypto';
import type { RiderChallengeInput, RiderIdentityPurpose } from '../models/rider.js';
import type { createRiderRepository } from '../repositories/rider.repository.js';

export function createRiderService(repository: ReturnType<typeof createRiderRepository>, secret: Buffer) {
  const key = createHmac('sha256', secret).update('ev-ferry-rider-identity-otp').digest();
  const digest = (id: string, purpose: RiderIdentityPurpose, code: string) =>
    createHmac('sha256', key).update(id + ':' + purpose + ':' + code).digest();
  return {
    ...repository,
    async issueChallenge(actor: string | null, input: RiderChallengeInput) {
      const id = randomUUID();
      const code = randomInt(1_000_000).toString().padStart(6, '0');
      const challenge = await repository.issue(actor, id, input, digest(id, input.purpose, code));
      if (!challenge || challenge.status === 'limited') return challenge;
      // This service is mounted only in the existing isolated development/test OTP preview.
      // Assisted OTPs are delivered through the server preview channel, never the staff API response.
      if (actor) console.info('Rider OTP preview delivery', JSON.stringify({ challengeId: id, otp: code }));
      return actor ? challenge : { id, purpose: input.purpose, status: challenge.status, expiresAt: challenge.expiresAt, otp: code };
    },
    verifyChallenge(id: string, purpose: RiderIdentityPurpose, code: string) {
      return repository.verify(id, purpose, digest(id, purpose, code));
    },
  };
}
