import { Module } from '@nestjs/common';
import { InvitationController } from './invitation.controller.js';
import { InvitationService } from './invitation.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { EventPublisherService } from '../events/event-publisher.service.js';

// RedisModule is @Global() and imported in AppModule, so RedisService is
// available for EventPublisherService without importing it here.
@Module({
  imports: [PrismaModule],
  controllers: [InvitationController],
  providers: [InvitationService, EventPublisherService],
  exports: [InvitationService],
})
export class InvitationModule {}