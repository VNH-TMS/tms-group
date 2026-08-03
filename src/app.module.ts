import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module.js';
import { GroupModule } from './group/group.module.js';
import { InvitationModule } from './invitation/invitation.module.js';

@Module({
  imports: [
    // Load .env file
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Database
    PrismaModule,
    // Features
    GroupModule,
    InvitationModule,
  ],
})
export class AppModule {}
