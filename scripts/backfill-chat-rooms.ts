#!/usr/bin/env ts-node
/**
 * Backfill Script: Create chat rooms for existing groups
 * 
 * This script creates chat rooms for all existing groups that don't have one yet.
 * It publishes group.created events via Redis to trigger chat room creation.
 * 
 * Usage:
 *   pnpm ts-node scripts/backfill-chat-rooms.ts
 */

import { PrismaClient } from '../generated/prisma';
import { Redis } from 'ioredis';

const prisma = new PrismaClient();
const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
  password: process.env.REDIS_PASSWORD,
});

interface GroupCreatedEvent {
  id: string;
  name: string;
  createdBy: string;
}

async function backfillChatRooms() {
  console.log('🔄 Starting chat room backfill...\n');

  try {
    // Get all active groups
    const groups = await prisma.group.findMany({
      where: {
        deletedAt: null,
      },
      include: {
        members: {
          where: { leftAt: null },
          select: {
            userId: true,
            role: true,
          },
        },
      },
    });

    console.log(`📊 Found ${groups.length} active groups\n`);

    let processed = 0;
    let skipped = 0;

    for (const group of groups) {
      // Find the owner
      const owner = group.members.find((m: any) => m.role === 'owner');
      
      if (!owner) {
        console.log(`⚠️  Skipping group ${group.id} (${group.name}) - no owner found`);
        skipped++;
        continue;
      }

      // Publish group.created event
      const event: GroupCreatedEvent = {
        id: group.id,
        name: group.name,
        createdBy: owner.userId,
      };

      await redis.publish('group:events', JSON.stringify({
        type: 'group.created',
        data: event,
        timestamp: new Date().toISOString(),
      }));

      console.log(`✅ Published event for group: ${group.name} (${group.id})`);
      processed++;

      // Small delay to avoid overwhelming the system
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    console.log(`\n📈 Backfill complete:`);
    console.log(`   - Processed: ${processed} groups`);
    console.log(`   - Skipped: ${skipped} groups`);
    console.log(`\n💡 Chat rooms will be created asynchronously by tms-chat service`);
  } catch (error) {
    console.error('❌ Backfill failed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
    await redis.quit();
  }
}

backfillChatRooms();