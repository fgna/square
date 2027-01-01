import { instanceCapabilities } from './capabilities';

export type DirectMessagePolicy = 'open' | 'disabled' | 'approved-contacts';
export function parseDirectMessagePolicy(value: string | undefined, managedProfiles: boolean): DirectMessagePolicy {
  if (value === undefined) return managedProfiles ? 'disabled' : 'open';
  if (value === 'open' || value === 'disabled' || value === 'approved-contacts') return value;
  throw new Error('Invalid SQUARE_DIRECT_MESSAGE_POLICY: expected open, disabled, or approved-contacts');
}
export const directMessagePolicy = parseDirectMessagePolicy(
  process.env.SQUARE_DIRECT_MESSAGE_POLICY, instanceCapabilities.has('managed-profiles'),
);

export function contactKey(a: string, b: string) {
  const [firstUserId, secondUserId] = [a, b].sort();
  return { firstUserId, secondUserId };
}
