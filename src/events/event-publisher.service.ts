import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

export interface GroupCreatedEvent {
  groupId: string;
  name: string;
  createdBy: string;
  createdAt: string;
}

export interface MemberAddedEvent {
  groupId: string;
  userId: string;
  addedBy: string;
  addedAt: string;
}

export interface MemberRemovedEvent {
  groupId: string;
  userId: string;
  removedBy: string;
  removedAt: string;
}

export interface OwnershipTransferredEvent {
  groupId: string;
  previousOwnerId: string;
  newOwnerId: string;
  transferredAt: string;
}

@Injectable()
export class EventPublisherService {
  private readonly logger = new Logger(EventPublisherService.name);

  constructor(private readonly redis: RedisService) {}

  async publishGroupCreated(group: {
    id: string;
    name: string;
    createdBy: string;
  }): Promise<void> {
    const event: GroupCreatedEvent = {
      groupId: group.id,
      name: group.name,
      createdBy: group.createdBy,
      createdAt: new Date().toISOString(),
    };

    try {
      await this.redis.publish('group.created', JSON.stringify(event));
      this.logger.log(`Published group.created event for group ${group.id}`);
    } catch (error) {
      this.logger.error('Failed to publish group.created event', error);
    }
  }

  async publishMemberAdded(
    groupId: string,
    userId: string,
    addedBy: string,
  ): Promise<void> {
    const event: MemberAddedEvent = {
      groupId,
      userId,
      addedBy,
      addedAt: new Date().toISOString(),
    };

    try {
      await this.redis.publish('group.member.added', JSON.stringify(event));
      this.logger.log(
        `Published group.member.added event for user ${userId} in group ${groupId}`,
      );
    } catch (error) {
      this.logger.error('Failed to publish group.member.added event', error);
    }
  }

  async publishMemberRemoved(
    groupId: string,
    userId: string,
    removedBy: string,
  ): Promise<void> {
    const event: MemberRemovedEvent = {
      groupId,
      userId,
      removedBy,
      removedAt: new Date().toISOString(),
    };

    try {
      await this.redis.publish('group.member.removed', JSON.stringify(event));
      this.logger.log(
        `Published group.member.removed event for user ${userId} in group ${groupId}`,
      );
    } catch (error) {
      this.logger.error('Failed to publish group.member.removed event', error);
    }
  }

  async publishOwnershipTransferred(
    groupId: string,
    previousOwnerId: string,
    newOwnerId: string,
  ): Promise<void> {
    const event: OwnershipTransferredEvent = {
      groupId,
      previousOwnerId,
      newOwnerId,
      transferredAt: new Date().toISOString(),
    };

    try {
      await this.redis.publish(
        'group.ownership.transferred',
        JSON.stringify(event),
      );
      this.logger.log(
        `Published group.ownership.transferred event for group ${groupId} (${previousOwnerId} -> ${newOwnerId})`,
      );
    } catch (error) {
      this.logger.error(
        'Failed to publish group.ownership.transferred event',
        error,
      );
    }
  }
}