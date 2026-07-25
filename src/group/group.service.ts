import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateGroupDto, UpdateGroupDto, AddMemberDto } from './dto/index.js';

@Injectable()
export class GroupService {
  constructor(private readonly prisma: PrismaService) {}

  // ─────────────────────────────────────────
  // GROUP CRUD
  // ─────────────────────────────────────────

  /**
   * Tạo nhóm mới + tự động thêm người tạo là owner
   */
  async createGroup(userId: string, dto: CreateGroupDto, username: string) {
    // Use transaction: create group + add creator as owner member
    return this.prisma.client.$transaction(async (tx) => {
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
  }

  /**
   * Lấy tất cả nhóm mà user thuộc về (sở hữu hoặc tham gia)
   * Bỏ qua nhóm đã soft-delete và member đã rời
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
   * Xem chi tiết 1 nhóm (phải là member)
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
   * Cập nhật tên/mô tả nhóm (chỉ owner)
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
   * Soft-delete nhóm (chỉ owner)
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
   * Thêm thành viên vào nhóm (chỉ owner)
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

    if (previousMember) {
      // Reactivate: clear leftAt
      return this.prisma.groupMember.update({
        where: { id: previousMember.id },
        data: {
          leftAt: null,
          role: 'staff',
          joinedAt: new Date(),
          username: dto.username,
        },
      });
    }

    // Create new member record
    return this.prisma.groupMember.create({
      data: {
        groupId,
        userId: dto.userId,
        username: dto.username,
        role: 'staff',
      },
    });
  }

  /**
   * Xóa thành viên khỏi nhóm (owner xóa staff, hoặc staff tự rời)
   * Set leftAt thay vì xóa hẳn record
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

    return {
      message: isSelf
        ? 'Bạn đã rời nhóm thành công'
        : `Đã xóa thành viên khỏi nhóm`,
    };
  }

  /**
   * Tạo link mời vào nhóm (chỉ owner)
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
   * Lấy danh sách thành viên đang active của nhóm (phải là member)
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
  // HELPERS
  // ─────────────────────────────────────────

  /**
   * Validate rằng user là owner của group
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
   * Self-join: user tự tham gia nhóm (qua invite link)
   * Không cần owner approve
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

    return {
      message: 'Bạn đã tham gia nhóm thành công',
      groupName: group.name,
    };
  }
}
