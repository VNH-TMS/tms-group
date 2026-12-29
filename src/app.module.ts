import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { InternalSecretGuard } from './auth/internal-secret.guard.js';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { GroupModule } from './group/group.module.js';
import { InvitationModule } from './invitation/invitation.module.js';
import { UserContextMiddleware } from './middleware/user-context.middleware.js';

@Module({
  imports: [
    // Load .env file
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Database
    PrismaModule,
    // Redis
    RedisModule,
    // Features
    GroupModule,
    InvitationModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: InternalSecretGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Apply UserContextMiddleware to all routes
    consumer.apply(UserContextMiddleware).forRoutes('*');
  }
}
