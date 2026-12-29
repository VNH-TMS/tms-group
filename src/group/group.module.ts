import { Module } from '@nestjs/common';
import { GroupController } from './group.controller.js';
import { GroupService } from './group.service.js';
import { RedisModule } from '../redis/redis.module.js';
import { EventPublisherService } from '../events/event-publisher.service.js';

@Module({
  imports: [RedisModule],
  controllers: [GroupController],
  providers: [GroupService, EventPublisherService],
  exports: [GroupService],
})
export class GroupModule {}
