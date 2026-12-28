    import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { EventPublisherService } from '../events/event-publisher.service.js';
import { CreateGroupDto, UpdateGroupDto, AddMemberDto } from './dto/index.js';

const NOTIFICATION_SERVICE_URL =
  process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3040';

@Injectable()
export class GroupService {
  private readonly logger = new Logger(GroupService.name);

  constructor(
    private readonly prisma: PrismaService,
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
          entityType: payload.entityType || 'group',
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

  // ─────────────────────────────────────────
  // GROUP CRUD
  // ─────────────────────────────────────────

  /**
   * Create a new group and automatically add the creator as owner
   */
  async createGroup(userId: string, dto: CreateGroupDto, username: string) {
    // Use transaction: create group + add creator as owner member
    const result = await this.prisma.client.$transaction(async (tx) => {
      const group = await tx.group.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          ownerId: userId,
        },
      });

      // Auto-add creator as owner member
      await tx.groupMember.create({
        data: {
          groupId: group.id,
          userId: userId,
          username: username,
          role: 'owner',
        },
      });

      return {
        ...group,
        members: [
          {
            userId,
            username: username,
            role: 'owner',
            joinedAt: group.createdAt,
          },
        ],
      };
    });

    // Publish event after transaction
    await this.eventPublisher.publishGroupCreated({
      id: result.id,
      name: result.name,
      createdBy: userId,
    });

    return result;
  }

  /**
   * Get all groups the user belongs to (owned or joined)
   * Excludes soft-deleted groups and members who have left
   */
  async findAllGroups(userId: string) {
    const memberships = await this.prisma.groupMember.findMany({
      where: {
        userId,
        leftAt: null, // Chỉ lấy member đang active
      },
      include: {
        group: {
          include: {
            members: {
              where: { leftAt: null },
              select: {
                userId: true,
                username: true,
                role: true,
                joinedAt: true,
              },
            },
          },
        },
      },
      orderBy: {
        joinedAt: 'desc',
      },
    });

    // Filter out soft-deleted groups
    return memberships
      .filter((m) => m.group.deletedAt === null)
      .map((m) => ({
        ...m.group,
        myRole: m.role,
        memberCount: m.group.members.length,
      }));
  }

  /**
   * Get details for a single group (member only)
   */
  async findOneGroup(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: {
        members: {
          where: { leftAt: null },
          select: {
            id: true,
            userId: true,
            username: true,
            role: true,
            joinedAt: true,
          },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tìm thấy (id: ${groupId})`);
    }

    // Check membership
    const membership = group.members.find((m) => m.userId === userId);
    if (!membership) {
      throw new ForbiddenException('Bạn không phải thành viên của nhóm này');
    }

    // Find owner's username from members list
    const ownerUsername =
      group.members.find((m) => m.userId === group.ownerId)?.username ?? null;

    return {
      ...group,
      myRole: membership.role,
      memberCount: group.members.length,
      ownerUsername,
    };
  }

  /**
   * Update group name/description (owner only)
   */
  async updateGroup(userId: string, groupId: string, dto: UpdateGroupDto) {
    await this.validateOwner(userId, groupId);

    return this.prisma.group.update({
      where: { id: groupId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
      },
    });
  }

  /**
   * Soft-delete group (owner only)
   */
  async softDeleteGroup(userId: string, groupId: string) {
    await this.validateOwner(userId, groupId);

    await this.prisma.group.update({
      where: { id: groupId },
      data: { deletedAt: new Date() },
    });

    return { message: `Nhóm đã xóa thành công (id: ${groupId})` };
  }

  // ─────────────────────────────────────────
  // MEMBER MANAGEMENT
  // ─────────────────────────────────────────

  /**
   * Add member to group (owner only)
   */
  async addMember(userId: string, groupId: string, dto: AddMemberDto) {
    await this.validateOwner(userId, groupId);

    // Cannot add yourself (owner is already a member)
    if (dto.userId === userId) {
      throw new BadRequestException('Bạn đã là chủ nhóm, không cần thêm lại');
    }

    // Check if user is already an active member
    const existingMember = await this.prisma.groupMember.findFirst({
      where: {
        groupId,
        userId: dto.userId,
        leftAt: null,
      },
    });

    if (existingMember) {
      throw new ConflictException('Người dùng này đã là thành viên của nhóm');
    }

    // Check if user previously left — reactivate instead of creating new record
    const previousMember = await this.prisma.groupMember.findFirst({
      where: {
        groupId,
        userId: dto.userId,
        leftAt: { not: null },
      },
    });

    let result;
    if (previousMember) {
      // Reactivate: clear leftAt
      result = await this.prisma.groupMember.update({
        where: { id: previousMember.id },
        data: {
          leftAt: null,
          role: 'staff',
          joinedAt: new Date(),
          username: dto.username,
        },
      });
    } else {
      // Create new member record
      result = await this.prisma.groupMember.create({
        data: {
          groupId,
          userId: dto.userId,
          username: dto.username,
          role: 'staff',
        },
      });
    }

    // Publish event
    await this.eventPublisher.publishMemberAdded(groupId, dto.userId, userId);

    return result;
  }

  /**
   * Remove member from group (owner removes staff, or staff leaves voluntarily)
   * Sets leftAt instead of hard-deleting the record
   */
  async removeMember(
    currentUserId: string,
    groupId: string,
    targetUserId: string,
  ) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tìm thấy (id: ${groupId})`);
    }

    const isOwner = group.ownerId === currentUserId;
    const isSelf = currentUserId === targetUserId;

    // Owner cannot remove themselves
    if (isOwner && isSelf) {
      throw new BadRequestException(
        'Chủ nhóm không thể tự rời nhóm. Hãy xóa nhóm hoặc chuyển quyền.',
      );
    }

    // Only owner can remove others, or staff can remove themselves
    if (!isOwner && !isSelf) {
      throw new ForbiddenException(
        'Chỉ chủ nhóm mới có quyền xóa thành viên khác',
      );
    }

    // Find active membership
    const membership = await this.prisma.groupMember.findFirst({
      where: {
        groupId,
        userId: targetUserId,
        leftAt: null,
      },
    });

    if (!membership) {
      throw new NotFoundException('Thành viên không tìm thấy hoặc đã rời nhóm');
    }

    // Soft-remove: set leftAt
    await this.prisma.groupMember.update({
      where: { id: membership.id },
      data: { leftAt: new Date() },
    });

    // Publish event
    await this.eventPublisher.publishMemberRemoved(groupId, targetUserId, currentUserId);

    return {
      message: isSelf
        ? 'Bạn đã rời nhóm thành công'
        : `Đã xóa thành viên khỏi nhóm`,
    };
  }

  /**
   * Transfer group ownership (Owner) to an active group member
   */
  async transferOwnership(
    currentUserId: string,
    groupId: string,
    newOwnerId: string,
  ) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tìm thấy (id: ${groupId})`);
    }

    if (group.ownerId !== currentUserId) {
      throw new ForbiddenException(
        'Chỉ Trưởng nhóm hiện tại mới có quyền chuyển giao quyền sở hữu nhóm',
      );
    }

    if (newOwnerId === currentUserId) {
      throw new BadRequestException('Bạn đã là Trưởng nhóm của nhóm này');
    }

    const newOwnerMembership = await this.prisma.groupMember.findFirst({
      where: {
        groupId,
        userId: newOwnerId,
        leftAt: null,
      },
    });

    if (!newOwnerMembership) {
      throw new BadRequestException(
        'Người nhận quyền phải là thành viên đang hoạt động trong nhóm',
      );
    }

    await this.prisma.client.$transaction(async (tx) => {
      await tx.group.update({
        where: { id: groupId },
        data: { ownerId: newOwnerId },
      });

      await tx.groupMember.updateMany({
        where: {
          groupId,
          userId: currentUserId,
          leftAt: null,
        },
        data: { role: 'staff' },
      });

      await tx.groupMember.update({
        where: { id: newOwnerMembership.id },
        data: { role: 'owner' },
      });
    });

    await this.eventPublisher.publishOwnershipTransferred(
      groupId,
      currentUserId,
      newOwnerId,
    );

    void this.sendNotification({
      userId: newOwnerId,
      triggerType: 'GROUP_OWNERSHIP_TRANSFERRED',
      title: 'Bạn đã trở thành Trưởng nhóm',
      message: `Bạn vừa được chuyển giao quyền Trưởng nhóm "${group.name}".`,
      entityType: 'group',
      entityId: groupId,
      actorId: currentUserId,
      link: `/dashboard/groups/${groupId}`,
    });

    return {
      message: `Đã chuyển quyền Trưởng nhóm cho ${newOwnerMembership.username || newOwnerId}`,
      groupId,
      previousOwnerId: currentUserId,
      newOwnerId,
    };
  }

  /**
   * Create group invite link (owner only)
   */
  async generateInviteLink(userId: string, groupId: string) {
    await this.validateOwner(userId, groupId);

    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true, name: true },
    });

    if (!group) {
      throw new NotFoundException('Nhóm không tồn tại');
    }

    const inviteLink = `/dashboard/groups/${groupId}/join`;
    
    return {
      groupId: group.id,
      groupName: group.name,
      inviteLink,
      message: 'Link mời đã được tạo',
    };
  }

  /**
   * Get active members list for a group (member only)
   */
  async findMembers(userId: string, groupId: string) {
    // Validate membership first
    await this.findOneGroup(userId, groupId);

    return this.prisma.groupMember.findMany({
      where: {
        groupId,
        leftAt: null,
      },
      select: {
        id: true,
        userId: true,
        username: true,
        role: true,
        joinedAt: true,
      },
      orderBy: [
        { role: 'asc' }, // 'owner' comes before 'staff' alphabetically
        { joinedAt: 'asc' },
      ],
    });
  }

  // ─────────────────────────────────────────
  // ADMIN PORTAL OPERATIONS
  // ─────────────────────────────────────────

  async adminListAllGroups() {
    const [groups, pendingInvitationsCount] = await Promise.all([
      this.prisma.group.findMany({
        where: { deletedAt: null },
        include: {
          members: {
            where: { leftAt: null },
            select: {
              id: true,
              userId: true,
              username: true,
              role: true,
              joinedAt: true,
            },
            orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.groupInvitation.count({
        where: { status: { in: ['pending', 'pending_approval'] } },
      }),
    ]);

    const totalActiveMemberships = groups.reduce(
      (sum, g) => sum + g.members.length,
      0,
    );

    return {
      totalGroups: groups.length,
      totalActiveMemberships,
      pendingInvitationsCount,
      data: groups.map((g) => ({
        id: g.id,
        name: g.name,
        description: g.description,
        ownerId: g.ownerId,
        inviteLinkEnabled: g.inviteLinkEnabled,
        memberCount: g.members.length,
        members: g.members,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })),
    };
  }

  async adminForceAssignOwner(
    groupId: string,
    newOwnerId: string,
    newOwnerUsername?: string,
    adminActorId?: string,
  ) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tồn tại hoặc đã bị xóa (id: ${groupId})`);
    }

    const previousOwnerId = group.ownerId;

    await this.prisma.client.$transaction(async (tx) => {
      await tx.group.update({
        where: { id: groupId },
        data: { ownerId: newOwnerId },
      });

      await tx.groupMember.updateMany({
        where: {
          groupId,
          role: 'owner',
          leftAt: null,
          NOT: { userId: newOwnerId },
        },
        data: { role: 'staff' },
      });

      const existing = await tx.groupMember.findUnique({
        where: {
          groupId_userId: { groupId, userId: newOwnerId },
        },
      });

      if (existing) {
        await tx.groupMember.update({
          where: { id: existing.id },
          data: {
            role: 'owner',
            leftAt: null,
            ...(newOwnerUsername ? { username: newOwnerUsername } : {}),
          },
        });
      } else {
        await tx.groupMember.create({
          data: {
            groupId,
            userId: newOwnerId,
            username: newOwnerUsername || null,
            role: 'owner',
          },
        });
      }
    });

    await this.eventPublisher.publishOwnershipTransferred(
      groupId,
      previousOwnerId,
      newOwnerId,
    );

    void this.sendNotification({
      userId: newOwnerId,
      triggerType: 'GROUP_OWNERSHIP_TRANSFERRED',
      title: 'Bạn được Quản trị viên chỉ định làm Trưởng nhóm',
      message: `Quản trị viên hệ thống vừa bàn giao quyền Trưởng nhóm "${group.name}" cho bạn.`,
      entityType: 'group',
      entityId: groupId,
      actorId: adminActorId || previousOwnerId,
      link: `/dashboard/groups/${groupId}`,
    });

    return {
      message: `Đã gán quyền Trưởng nhóm "${group.name}" cho ${newOwnerUsername || newOwnerId}`,
      groupId,
      groupName: group.name,
      previousOwnerId,
      newOwnerId,
    };
  }

  async adminForceDeleteGroup(groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tồn tại hoặc đã bị xóa (id: ${groupId})`);
    }

    await this.prisma.group.update({
      where: { id: groupId },
      data: { deletedAt: new Date() },
    });

    return {
      message: `Đã xóa nhóm "${group.name}"`,
      groupId,
      groupName: group.name,
    };
  }

  // ─────────────────────────────────────────
  // HELPERS
  // ─────────────────────────────────────────

  /**
   * Validate that the user is the owner of the group
   */
  private async validateOwner(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException(`Nhóm không tìm thấy (id: ${groupId})`);
    }

    if (group.ownerId !== userId) {
      throw new ForbiddenException('Chỉ chủ nhóm mới có quyền thực hiện');
    }

    return group;
  }

  /**
   * Self-join: user joins a group directly via invite link
   * Does not require owner approval
   */
  async joinGroup(userId: string, groupId: string, username: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException('Nhóm không tồn tại hoặc đã bị xóa');
    }

    // Check if already a member
    const existing = await this.prisma.groupMember.findUnique({
      where: {
        groupId_userId: { groupId, userId },
      },
    });

    if (existing && existing.leftAt === null) {
      throw new ConflictException('Bạn đã là thành viên của nhóm này');
    }

    // Re-activate if previously left
    if (existing && existing.leftAt !== null) {
      await this.prisma.groupMember.update({
        where: { id: existing.id },
        data: { leftAt: null, role: 'staff', username: username },
      });
      await this.eventPublisher.publishMemberAdded(groupId, userId, userId);
      return {
        message: 'Bạn đã tham gia lại nhóm thành công',
        groupName: group.name,
      };
    }

    // New member
    await this.prisma.groupMember.create({
      data: {
        groupId,
        userId,
        username: username,
        role: 'staff',
      },
    });

    await this.eventPublisher.publishMemberAdded(groupId, userId, userId);

    return {
      message: 'Bạn đã tham gia nhóm thành công',
      groupName: group.name,
    };
  }

  // ─────────────────────────────────────────
  // INVITE LINK MANAGEMENT
  // ─────────────────────────────────────────

  /**
   * Enable/regenerate invite link (leader only)
   */
  async enableInviteLink(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group) {
      throw new NotFoundException('Nhóm không tồn tại');
    }

    if (group.deletedAt) {
      throw new NotFoundException('Nhóm đã bị xóa');
    }

    if (group.ownerId !== userId) {
      throw new ForbiddenException('Chỉ leader mới có thể bật link mời');
    }

    // Generate secure random token
    const token = this.generateSecureToken();

    await this.prisma.group.update({
      where: { id: groupId },
      data: {
        inviteLinkEnabled: true,
        inviteLinkToken: token,
        inviteLinkUpdatedAt: new Date(),
      },
    });

    return {
      enabled: true,
      token,
      url: `${process.env.CLIENT_URL || 'http://localhost:3000'}/dashboard/groups/${groupId}/join`,
    };
  }

  /**
   * Disable invite link (leader only)
   */
  async disableInviteLink(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group) {
      throw new NotFoundException('Nhóm không tồn tại');
    }

    if (group.ownerId !== userId) {
      throw new ForbiddenException('Chỉ leader mới có thể tắt link mời');
    }

    await this.prisma.group.update({
      where: { id: groupId },
      data: {
        inviteLinkEnabled: false,
        inviteLinkUpdatedAt: new Date(),
      },
    });

    return { enabled: false, message: 'Đã tắt link mời' };
  }

  /**
   * Get invite link info
   */
  async getInviteLinkInfo(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        name: true,
        ownerId: true,
        inviteLinkEnabled: true,
        inviteLinkToken: true,
        inviteLinkUpdatedAt: true,
      },
    });

    if (!group) {
      throw new NotFoundException('Nhóm không tồn tại');
    }

    // Check if user is member
    const membership = await this.prisma.groupMember.findFirst({
      where: { groupId, userId, leftAt: null },
    });

    if (!membership) {
      throw new ForbiddenException('Bạn không phải thành viên của nhóm này');
    }

    const isLeader = group.ownerId === userId;

    return {
      enabled: group.inviteLinkEnabled,
      token: isLeader ? group.inviteLinkToken : null, // Only leader sees token
      url: group.inviteLinkEnabled && group.inviteLinkToken
        ? `${process.env.CLIENT_URL || 'http://localhost:3000'}/dashboard/groups/${groupId}/join`
        : null,
      isLeader,
      updatedAt: group.inviteLinkUpdatedAt,
    };
  }

  /**
   * Join group by groupId + inviteLinkToken (works for non-members clicking shared link)
   */
  async joinGroupWithInviteToken(
    groupId: string,
    token: string,
    userId: string,
    username: string,
  ) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: {
        members: {
          where: { leftAt: null },
          select: { userId: true, role: true },
        },
      },
    });

    if (!group || group.deletedAt !== null) {
      throw new NotFoundException('Nhóm không tồn tại hoặc đã bị xóa');
    }

    const existingMember = group.members.find((m) => m.userId === userId);
    if (existingMember) {
      return {
        alreadyMember: true,
        joined: true,
        message: 'Bạn đã là thành viên của nhóm này',
        groupName: group.name,
      };
    }

    if (group.ownerId === userId) {
      await this.prisma.groupMember.upsert({
        where: { groupId_userId: { groupId: group.id, userId } },
        update: { leftAt: null, role: 'owner', username },
        create: { groupId: group.id, userId, username, role: 'owner' },
      });
      await this.eventPublisher.publishMemberAdded(group.id, userId, userId);
      return {
        joined: true,
        message: 'Đã tham gia nhóm thành công',
        groupName: group.name,
      };
    }

    if (!group.inviteLinkEnabled || !group.inviteLinkToken) {
      throw new ForbiddenException('Link mời của nhóm này hiện đang tắt');
    }

    if (!token || token !== group.inviteLinkToken) {
      throw new ForbiddenException('Link mời không hợp lệ hoặc đã được làm mới');
    }

    // If Leader had already sent a direct pending invitation to this user, accept & join directly
    const directInvitation = await this.prisma.groupInvitation.findFirst({
      where: {
        groupId: group.id,
        inviteeId: userId,
        status: 'pending',
        expiresAt: { gt: new Date() },
      },
    });

    if (directInvitation) {
      await this.prisma.$transaction(async (tx) => {
        await tx.groupInvitation.update({
          where: { id: directInvitation.id },
          data: { status: 'accepted', respondedAt: new Date() },
        });
        await tx.groupMember.upsert({
          where: { groupId_userId: { groupId: group.id, userId } },
          update: { leftAt: null, role: 'staff', username, joinedAt: new Date() },
          create: { groupId: group.id, userId, username, role: 'staff' },
        });
      });

      // Publish member added event after transaction commits
      await this.eventPublisher.publishMemberAdded(
        group.id,
        userId,
        directInvitation.inviterId,
      );

      await this.sendNotification({
        userId: group.ownerId,
        triggerType: 'INVITATION_ACCEPTED',
        title: `${username} đã tham gia nhóm`,
        message: `${username} đã tham gia nhóm "${group.name}" qua link mời`,
        entityType: 'invitation',
        entityId: directInvitation.id,
        actorId: userId,
        link: `/dashboard/groups/${group.id}`,
      });

      return {
        joined: true,
        message: 'Đã tham gia nhóm thành công',
        groupName: group.name,
      };
    }

    // Check if an active pending_approval request already exists so clicking link twice is idempotent
    const existingPendingApproval = await this.prisma.groupInvitation.findFirst({
      where: {
        groupId: group.id,
        inviteeId: userId,
        status: 'pending_approval',
        expiresAt: { gt: new Date() },
      },
    });

    if (existingPendingApproval) {
      return {
        pendingApproval: true,
        message: 'Yêu cầu tham gia đã được gửi trước đó. Vui lòng chờ Trưởng nhóm phê duyệt.',
        groupName: group.name,
      };
    }

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invitation = await this.prisma.groupInvitation.create({
      data: {
        groupId: group.id,
        groupName: group.name,
        inviterId: userId,
        inviterName: username,
        inviteeId: userId,
        inviteeName: username,
        status: 'pending_approval',
        invitationType: 'link',
        requiresApproval: true,
        expiresAt,
      },
    });

    await this.sendNotification({
      userId: group.ownerId,
      triggerType: 'PROPOSAL_RECEIVED',
      title: 'Yêu cầu tham gia nhóm mới',
      message: `${username} muốn tham gia nhóm "${group.name}" qua link mời`,
      entityType: 'invitation',
      entityId: invitation.id,
      actorId: userId,
      link: `/dashboard/groups/${group.id}`,
    });

    return {
      pendingApproval: true,
      message: 'Yêu cầu tham gia đã được gửi. Vui lòng chờ Trưởng nhóm phê duyệt.',
      groupName: group.name,
    };
  }

  /**
   * Join group via invite link
   */
  async joinViaLink(token: string, userId: string, username: string) {
    // Find group by token
    const group = await this.prisma.group.findUnique({
      where: { inviteLinkToken: token },
      include: {
        members: {
          where: { leftAt: null },
          select: { userId: true, role: true },
        },
      },
    });

    if (!group) {
      throw new NotFoundException('Link mời không hợp lệ');
    }

    if (group.deletedAt) {
      throw new NotFoundException('Nhóm đã bị xóa');
    }

    if (!group.inviteLinkEnabled) {
      throw new ForbiddenException('Link mời đã bị tắt');
    }

    // Check if already a member
    const existingMember = group.members.find((m) => m.userId === userId);
    if (existingMember) {
      return {
        alreadyMember: true,
        message: 'Bạn đã là thành viên của nhóm này',
        groupName: group.name,
      };
    }

    // Check if user is the one sharing the link
    const isLeader = group.ownerId === userId;

    if (isLeader) {
      // Leader sharing link = direct join (shouldn't happen but handle it)
      await this.prisma.groupMember.create({
        data: {
          groupId: group.id,
          userId,
          username,
          role: 'owner', // Keep leader role
        },
      });

      await this.eventPublisher.publishMemberAdded(group.id, userId, userId);

      return {
        joined: true,
        message: 'Đã tham gia nhóm thành công',
        groupName: group.name,
      };
    }

    // Check if sharer is staff (requires approval)
    // We can't know who shared, so we assume: if not leader, requires approval
    const requiresApproval = !isLeader;

    if (!requiresApproval) {
      // Direct join
      await this.prisma.groupMember.create({
        data: {
          groupId: group.id,
          userId,
          username,
          role: 'staff',
        },
      });

      await this.eventPublisher.publishMemberAdded(group.id, userId, userId);

      return {
        joined: true,
        message: 'Đã tham gia nhóm thành công',
        groupName: group.name,
      };
    }

    // Requires approval - create pending invitation
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invitation = await this.prisma.groupInvitation.create({
      data: {
        groupId: group.id,
        groupName: group.name,
        inviterId: userId, // Person joining is marked as inviter (self-invite via link)
        inviterName: username,
        inviteeId: userId,
        inviteeName: username,
        status: 'pending_approval',
        invitationType: 'link',
        requiresApproval: true,
        expiresAt,
      },
    });

    // Notify leader about proposal
    await this.sendNotification({
      userId: group.ownerId,
      triggerType: 'PROPOSAL_RECEIVED',
      title: 'Yêu cầu tham gia nhóm mới',
      message: `${username} muốn tham gia nhóm "${group.name}"`,
      entityType: 'invitation',
      entityId: invitation.id,
      actorId: userId,
      link: `/dashboard/groups/${group.id}`,
    });

    return {
      pendingApproval: true,
      message: 'Yêu cầu tham gia đã được gửi. Vui lòng chờ leader phê duyệt.',
      groupName: group.name,
    };
  }

  /**
   * Get pending approvals for a group (leader only)
   */
  async getPendingApprovals(userId: string, groupId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
    });

    if (!group) {
      throw new NotFoundException('Nhóm không tồn tại');
    }

    if (group.ownerId !== userId) {
      throw new ForbiddenException('Chỉ leader mới có thể xem yêu cầu chờ duyệt');
    }

    const pendingInvitations = await this.prisma.groupInvitation.findMany({
      where: {
        groupId,
        status: 'pending_approval',
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return pendingInvitations.map((inv) => ({
      id: inv.id,
      inviteeName: inv.inviteeName,
      inviteeId: inv.inviteeId,
      inviterName: inv.inviterName,
      invitedBy: inv.inviterId,
      invitedByName: inv.inviterName,
      invitationType: inv.invitationType,
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
    }));
  }

  // ─────────────────────────────────────────
  // HELPERS
  // ─────────────────────────────────────────

  /**
   * Generate cryptographically secure random token
   */
  private generateSecureToken(): string {
    return randomBytes(32).toString('hex');
  }
}
