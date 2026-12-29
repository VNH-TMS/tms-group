import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private publisher: Redis;

  constructor(private configService: ConfigService) {}

  async onModuleInit() {
    const redisUrl = this.configService.get<string>(
      'REDIS_URL',
      'redis://localhost:6379',
    );

    this.publisher = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

    this.publisher.on('connect', () =>
      this.logger.log('Redis publisher connected'),
    );
    this.publisher.on('error', (err: Error) =>
      this.logger.error('Redis publisher error', err),
    );
  }

  async onModuleDestroy() {
    await this.publisher?.quit();
  }

  getPublisher(): Redis {
    return this.publisher;
  }

  async publish(channel: string, message: string): Promise<void> {
    await this.publisher.publish(channel, message);
  }
}