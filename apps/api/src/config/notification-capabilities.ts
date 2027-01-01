import { type NotificationType } from '@prisma/client';
import { instanceCapabilities, type Capability } from './capabilities';

const featureTypes: [Capability, NotificationType[]][] = [
  ['feed', ['REACTION', 'COMMENT', 'MENTION', 'ANNOUNCEMENT']],
  ['messages', ['MESSAGE']],
  ['events', ['EVENT_REMINDER', 'EVENT_PROPOSAL']],
  ['learning-groups', ['GROUP_INVITE']],
];

/** Historical notifications are retained but must not surface a disabled feature. */
export function hiddenNotificationTypes(): NotificationType[] {
  return featureTypes.flatMap(([capability, types]) => instanceCapabilities.has(capability) ? [] : types);
}
