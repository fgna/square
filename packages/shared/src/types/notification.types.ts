export type NotificationType = 'REACTION' | 'COMMENT' | 'MENTION' | 'EVENT_REMINDER' | 'MESSAGE' | 'GROUP_INVITE' | 'ANNOUNCEMENT' | 'EVENT_PROPOSAL';

export interface Notification {
  id: string;
  userId: string;
  actorId: string | null;
  actor: { id: string; name: string; avatarUrl?: string | null } | null;
  type: NotificationType;
  entityId: string | null;
  entityType: string | null;
  read: boolean;
  createdAt: string;
  /** Present when entityType is 'event'; null if the event has been deleted. */
  event?: { id: string; title: string; startsAt: string } | null;
  /** Present when entityType is 'proposal'; null if the proposal has been deleted. votingEndsAt is null once an admin closed it. */
  proposal?: { id: string; title: string; votingEndsAt: string | null } | null;
}

export interface PaginatedNotifications {
  data: Notification[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
