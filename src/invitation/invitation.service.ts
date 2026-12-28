import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { EventPublisherService } from '../events/event-publisher.service.js';

const NOTIFICATION_SERVICE_URL =
  process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3040';

@Injectable()
export class InvitationService {
  private readonly logger = new Logger(InvitationService.name);

  constructor(
    private prisma: PrismaService,
    private readonly eventPublisher: EventPublisherService,
  ) {}

  // ============================================================
  // Notification Helper
  // ============================================================
  private async sendNotification(payload: {
    userId: string;
    triggerType: string;
    title: string;
    message: string;
    entityType?: string;
    entityId?: string;
    actorId?: string;
    link?: string;
  }) {
    try {
      const res = await fetch(`${NOTIFICATION_SERVICE_URL}/notifications`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': process.env.INTERNAL_SECRET || '',
        },
        body: JSON.stringify({
          userId: payload.userId,
          triggerType: payload.triggerType,
          recipientScope: 'individual',
          title: payload.title,
          message: payload.message,
          entityType: payload.entityType || 'invitation',
          entityId: payload.entityId,
          actorId: payload.actorId,
          link: payload.link,
        }),
      });
      if (!res.ok) {
        this.logger.warn(`Notification send failed: ${res.status}`);
      }
    } catch (err) {
      this.logger.warn(`Notification service unreachable: ${err}`);
    }
  }

  /**
   * Create a new group invitation
   */
  async createInvitation(
    groupId: string,
    inviterId: string,
    inviterName: string,
    inviteeId: string,
    inviteeName: string,
    message?: string,
  ) {
    // 1. Check if group exists
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true, name: true, ownerId: true },
    });

    if (!group) {
      throw new NotFoundException('Group not found');
    }

    // 2. Check if user is the group owner ONLY (staff cannot invite)
    // Primary check: direct owner ID match
    const isGroupOwner = group.ownerId === inviterId;
    
    // Fallback check: check if user has 'owner' role in group_members table
    let isOwner = isGroupOwner;
    if (!isGroupOwner) {
      const member = await this.prisma.groupMember.findFirst({
        where: {
          groupId,
          userId: inviterId,
          role: 'owner',
          leftAt: null,
        },
        select: { role: true },
      });
      isOwner = member?.role === 'owner';
    }

    if (!isOwner) {
      throw new ForbiddenException(
        `Only group owner (leader) can send invitations. Group: ${group.name} (${groupId}), Owner ID: ${group.ownerId}, Your ID: ${inviterId}`,
      );
    }

    // 3. Cannot invite yourself
    if (inviterId === inviteeId) {
      throw new BadRequestException('Cannot invite yourself');
    }

    // 4. Check if user is already a member
    const existingMember = await this.prisma.groupMember.findFirst({
      where: {
        groupId,
        userId: inviteeId,
        leftAt: null, // active member
      },
    });

    if (existingMember) {
      throw new BadRequestException('User is already a member of this group');
    }

    // 5. Check for pending invitation
    const existingInvitation = await this.prisma.groupInvitation.findFirst({
      where: {
        groupId,
        inviteeId,
        status: 'pending',
        expiresAt: { gt: new Date() }, // not expired
      },
    });

    if (existingInvitation) {
      throw new BadRequestException('An invitation to this user is already pending');
    }

    // 6. Create invitation (expires in 7 days)
    // Owner sends invitation directly to invitee (status: 'pending')
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invitation = await this.prisma.groupInvitation.create({
      data: {
        groupId,
        groupName: group.name,
        inviterId,
        inviterName,
        inviteeId,
        inviteeName,
        status: 'pending',
        message,
        expiresAt,
      },
    });

    // Send notification to invitee
    await this.sendNotification({
      userId: inviteeId,
      triggerType: 'GROUP_INVITATION',
      title: `Lời mời tham gia nhóm "${group.name}"`,
      message: `${inviterName} mời bạn tham gia nhóm${message ? `: "${message}"` : ''}`,
      entityType: 'invitation',
      entityId: invitation.id,
      actorId: inviterId,
      link: `/dashboard/invitations`,
    });

    return invitation;
  }

  /**
   * Get all invitations for a user (pending only by default)
   */
  async getUserInvitations(userId: string, includePast = false) {
    const where: any = {
      inviteeId: userId,
    };

    if (!includePast) {
      where.status = 'pending';
      where.expiresAt = { gt: new Date() };
    }

    const invitations = await this.prisma.groupInvitation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    return invitations;
  }

  /**
   * Get all invitations for a group (owner only)
   */
  async getGroupInvitations(groupId: string, requesterId: string) {
    // Check if requester is owner
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: { ownerId: true },
    });

    if (!group) {
      throw new NotFoundException('Group not found');
    }

    if (group.ownerId !== requesterId) {
      throw new ForbiddenException('Only group owner can view invitations');
    }

    // The sender-facing list contains only active invitations. Accepted,
    // rejected, cancelled, and expired records are retained for audit but
    // disappear from the leader's "Đã gửi" view.
    const invitations = await this.prisma.groupInvitation.findMany({
      where: {
        groupId,
        status: 'pending',
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    return invitations;
  }

  /**
   * Accept an invitation
   */
  async acceptInvitation(invitationId: string, userId: string) {
    // 1. Find invitation
    const invitation = await this.prisma.groupInvitation.findUnique({
      where: { id: invitationId },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    // 2. Check if user is the invitee
    if (invitation.inviteeId !== userId) {
      throw new ForbiddenException('This invitation is not for you');
    }

    // 3. Check if already accepted/rejected
    if (invitation.status !== 'pending') {
      throw new BadRequestException(`Invitation is already ${invitation.status}`);
    }

    // 4. Check if expired
    if (new Date() > invitation.expiresAt) {
      // Mark as expired
      await this.prisma.groupInvitation.update({
        where: { id: invitationId },
        data: { status: 'expired' },
      });
      throw new BadRequestException('Invitation has expired');
    }

    // 5. Check if user is already a member (race condition prevention)
    const existingMember = await this.prisma.groupMember.findFirst({
      where: {
        groupId: invitation.groupId,
        userId: invitation.inviteeId,
        leftAt: null,
      },
    });

    if (existingMember) {
      // Clean any previous historical accepted row so uq_active_invitation never throws P2002
      await this.prisma.groupInvitation.deleteMany({
        where: {
          groupId: invitation.groupId,
          inviteeId: invitation.inviteeId,
          status: 'accepted',
          id: { not: invitationId },
        },
      });
      await this.prisma.groupInvitation.update({
        where: { id: invitationId },
        data: { status: 'accepted', respondedAt: new Date() },
      });
      throw new BadRequestException('You are already a member of this group');
    }

    // 6. Use transaction: update invitation + create member
    const result = await this.prisma.$transaction(async (tx: PrismaClient) => {
      // Remove any previous historical accepted row so uq_active_invitation (group_id, invitee_id, status) never conflicts
      await tx.groupInvitation.deleteMany({
        where: {
          groupId: invitation.groupId,
          inviteeId: invitation.inviteeId,
          status: 'accepted',
          id: { not: invitationId },
        },
      });
      // Atomic conditional claim prevents race condition when user double-clicks accept
      const claimed = await tx.groupInvitation.updateMany({
        where: { id: invitationId, status: 'pending' },
        data: {
          status: 'accepted',
          respondedAt: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new BadRequestException('Invitation is already processed');
      }

      // Create or reactivate group member (handles former members with leftAt !== null)
      const member = await tx.groupMember.upsert({
        where: {
          groupId_userId: {
            groupId: invitation.groupId,
            userId: invitation.inviteeId,
          },
        },
        update: {
          leftAt: null,
          role: 'staff',
          username: invitation.inviteeName,
          joinedAt: new Date(),
        },
        create: {
          groupId: invitation.groupId,
          userId: invitation.inviteeId,
          username: invitation.inviteeName,
          role: 'staff',
        },
      });

      return { invitation, member };
    });

    // Publish member added event after transaction commits (never fail HTTP response on transient Redis error)
    try {
      await this.eventPublisher.publishMemberAdded(
        invitation.groupId,
        invitation.inviteeId,
        invitation.inviterId,
      );
    } catch (err) {
      this.logger.warn(
        `publishMemberAdded failed after acceptInvitation (${invitation.id}): ${err}`,
      );
    }

    // Send notification to inviter (group owner)
    await this.sendNotification({
      userId: invitation.inviterId,
      triggerType: 'INVITATION_ACCEPTED',
      title: `${invitation.inviteeName} đã chấp nhận lời mời`,
      message: `${invitation.inviteeName} đã tham gia nhóm "${invitation.groupName}"`,
      entityType: 'invitation',
      entityId: invitation.id,
      actorId: userId,
      link: `/dashboard/groups/${invitation.groupId}`,
    });

    return result;
  }

  /**
   * Reject an invitation
   */
  async rejectInvitation(invitationId: string, userId: string) {
    // 1. Find invitation
    const invitation = await this.prisma.groupInvitation.findUnique({
      where: { id: invitationId },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    // 2. Check if user is the invitee
    if (invitation.inviteeId !== userId) {
      throw new ForbiddenException('This invitation is not for you');
    }

    // 3. Check if already accepted/rejected
    if (invitation.status !== 'pending') {
      throw new BadRequestException(`Invitation is already ${invitation.status}`);
    }

    // 4. Update status to rejected
    const updated = await this.prisma.groupInvitation.update({
      where: { id: invitationId },
      data: {
        status: 'rejected',
        respondedAt: new Date(),
      },
    });

    // Send notification to inviter (group owner)
    await this.sendNotification({
      userId: invitation.inviterId,
      triggerType: 'INVITATION_REJECTED',
      title: `${invitation.inviteeName} đã từ chối lời mời`,
      message: `${invitation.inviteeName} đã từ chối lời mời tham gia nhóm "${invitation.groupName}"`,
      entityType: 'invitation',
      entityId: invitation.id,
      actorId: userId,
      link: `/dashboard/invitations`,
    });

    return updated;
  }

  /**
   * Cancel an invitation (owner only)
   */
  async cancelInvitation(invitationId: string, requesterId: string) {
    const invitation = await this.prisma.groupInvitation.findUnique({
      where: { id: invitationId },
      include: { group: true },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    if (invitation.group.ownerId !== requesterId) {
      throw new ForbiddenException('Only group owner can cancel invitations');
    }

    if (invitation.status !== 'pending') {
      throw new BadRequestException('Can only cancel pending invitations');
    }

    const updated = await this.prisma.groupInvitation.update({
      where: { id: invitationId },
      data: { status: 'expired', respondedAt: new Date() },
    });

    return updated;
  }

  /**
   * Clean up expired invitations (cron job)
   */
  async expireOldInvitations() {
    const result = await this.prisma.groupInvitation.updateMany({
      where: {
        status: 'pending',
        expiresAt: { lt: new Date() },
      },
      data: { status: 'expired' },
    });

    return { expired: result.count };
  }

  /**
   * Approve staff invitation (leader only)
   */
  async approveInvitation(invitationId: string, leaderId: string) {
    const invitation = await this.prisma.groupInvitation.findUnique({
      where: { id: invitationId },
      include: {
        group: {
          select: { id: true, name: true, ownerId: true },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Lời mời không tồn tại');
    }

    if (invitation.group.ownerId !== leaderId) {
      throw new ForbiddenException('Chỉ leader mới có thể phê duyệt');
    }

    if (invitation.status !== 'pending_approval') {
      throw new BadRequestException('Lời mời không ở trạng thái chờ duyệt');
    }

    // Atomically approve invitation AND add/reactivate user in group_members
    const updated = await this.prisma.$transaction(async (tx: PrismaClient) => {
      const approvedInv = await tx.groupInvitation.update({
        where: { id: invitationId },
        data: {
          status: 'approved',
          approvedBy: leaderId,
          approvedAt: new Date(),
          respondedAt: new Date(),
        },
      });

      await tx.groupMember.upsert({
        where: {
          groupId_userId: {
            groupId: invitation.groupId,
            userId: invitation.inviteeId,
          },
        },
        update: {
          leftAt: null,
          role: 'staff',
          username: invitation.inviteeName,
          joinedAt: new Date(),
        },
        create: {
          groupId: invitation.groupId,
          userId: invitation.inviteeId,
          username: invitation.inviteeName,
          role: 'staff',
        },
      });

      return approvedInv;
    });

    // Publish member added event after transaction commits (never fail HTTP response on transient Redis error)
    try {
      await this.eventPublisher.publishMemberAdded(
        invitation.groupId,
        invitation.inviteeId,
        leaderId,
      );
    } catch (err) {
      this.logger.warn(
        `publishMemberAdded failed after approveInvitation (${invitation.id}): ${err}`,
      );
    }

    // Notify staff about approval
    await this.sendNotification({
      userId: invitation.inviteeId,
      triggerType: 'PROPOSAL_APPROVED',
      title: 'Yêu cầu tham gia được chấp nhận',
      message: `Leader đã chấp nhận yêu cầu tham gia nhóm "${invitation.group.name}"`,
      entityType: 'invitation',
      entityId: invitationId,
      actorId: leaderId,
      link: `/dashboard/groups/${invitation.groupId}`,
    });

    return {
      message: 'Đã phê duyệt lời mời',
      invitation: updated,
    };
  }

  /**
   * Reject staff invitation by leader (leader only)
   */
  async rejectByLeader(invitationId: string, leaderId: string, reason?: string) {
    const invitation = await this.prisma.groupInvitation.findUnique({
      where: { id: invitationId },
      include: {
        group: {
          select: { id: true, name: true, ownerId: true },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Lời mời không tồn tại');
    }

    if (invitation.group.ownerId !== leaderId) {
      throw new ForbiddenException('Chỉ leader mới có thể từ chối');
    }

    if (invitation.status !== 'pending_approval') {
      throw new BadRequestException('Lời mời không ở trạng thái chờ duyệt');
    }

    // Update invitation to rejected
    await this.prisma.groupInvitation.update({
      where: { id: invitationId },
      data: {
        status: 'rejected_by_leader',
        respondedAt: new Date(),
        message: reason || invitation.message,
      },
    });

    // Notify staff about rejection
    await this.sendNotification({
      userId: invitation.inviteeId,
      triggerType: 'PROPOSAL_REJECTED',
      title: 'Yêu cầu tham gia bị từ chối',
      message: `Leader đã từ chối yêu cầu tham gia nhóm "${invitation.group.name}"${reason ? `: ${reason}` : ''}`,
      entityType: 'invitation',
      entityId: invitationId,
      actorId: leaderId,
      link: `/dashboard?view=groups`,
    });

    return {
      message: 'Đã từ chối lời mời',
    };
  }
}
