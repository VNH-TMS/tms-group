import 'dotenv/config';
import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  public client: InstanceType<typeof PrismaClient>;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is not set');
    }

    const adapter = new PrismaPg({ connectionString });
    this.client = new PrismaClient({ adapter });
  }

  async onModuleInit() {
    await this.client.$connect();
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
  }

  // Proxy getters for direct model access
  get group() {
    return this.client.group;
  }

  get groupMember() {
    return this.client.groupMember;
  }

  get groupInvitation() {
    return this.client.groupInvitation;
  }

  // For transaction support
  get $transaction() {
    return this.client.$transaction.bind(this.client);
  }
}
