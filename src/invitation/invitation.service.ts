import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

@Injectable()
export class InvitationService {
  constructor(private prisma: PrismaService) {}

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

    // 2. Check if user is the group owner OR has owner/staff role in group_members
    // Primary check: direct owner ID match
    const isGroupOwner = group.ownerId === inviterId;
    
    // Fallback check: check if user has 'owner' or 'staff' role in group_members table
    let memberRole: 'owner' | 'staff' | null = null;
    if (!isGroupOwner) {
      const member = await this.prisma.groupMember.findFirst({
        where: {
          groupId,
          userId: inviterId,
          role: { in: ['owner', 'staff'] },
          leftAt: null,
        },
        select: { role: true },
      });
      memberRole = member?.role as 'owner' | 'staff' | null;
    } else {
      memberRole = 'owner';
    }

    if (!memberRole) {
      throw new ForbiddenException(
        `Only group owner or staff can send invitations. Group: ${group.name} (${groupId}), Owner ID: ${group.ownerId}, Your ID: ${inviterId}`,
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
    // Determine initial status based on inviter role:
    // - Owner: 'pending' (can be accepted immediately by invitee)
    // - Staff: 'pending_approval' (needs owner approval first)
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const initialStatus = memberRole === 'owner' ? 'pending' : 'pending_approval';

    const invitation = await this.prisma.groupInvitation.create({
      data: {
        groupId,
        groupName: group.name,
        inviterId,
        inviterName,
        inviteeId,
        inviteeName,
        status: initialStatus,
        message,
        expiresAt,
      },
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

    const invitations = await this.prisma.groupInvitation.findMany({
      where: { groupId },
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
      // Mark invitation as accepted but don't create duplicate member
      await this.prisma.groupInvitation.update({
        where: { id: invitationId },
        data: { status: 'accepted', respondedAt: new Date() },
      });
      throw new BadRequestException('You are already a member of this group');
    }

    // 6. Use transaction: update invitation + create member
    const result = await this.prisma.$transaction(async (tx: PrismaClient) => {
      // Update invitation status
      await tx.groupInvitation.update({
        where: { id: invitationId },
        data: {
          status: 'accepted',
          respondedAt: new Date(),
        },
      });

      // Create group member
      const member = await tx.groupMember.create({
        data: {
          groupId: invitation.groupId,
          userId: invitation.inviteeId,
          username: invitation.inviteeName,
          role: 'staff',
        },
      });

      return { invitation, member };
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

    // Update invitation to approved
    const updated = await this.prisma.groupInvitation.update({
      where: { id: invitationId },
      data: {
        status: 'approved',
        approvedBy: leaderId,
        approvedAt: new Date(),
      },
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

    return {
      message: 'Đã từ chối lời mời',
    };
  }
}
