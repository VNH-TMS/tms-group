import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Headers,
  ParseUUIDPipe,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiHeader,
  ApiParam,
} from '@nestjs/swagger';
import { GroupService } from './group.service.js';
import {
  CreateGroupDto,
  UpdateGroupDto,
  AddMemberDto,
  TransferOwnershipDto,
} from './dto/index.js';

@ApiTags('Groups')
@ApiHeader({
  name: 'x-user-id',
  description: 'User ID (UUID) — forward từ Gateway/Proxy',
  required: true,
  example: '550e8400-e29b-41d4-a716-446655440000',
})
@Controller('groups')
export class GroupController {
  constructor(private readonly groupService: GroupService) {}

  /**
   * Lấy userId từ header
   */
  private getUserId(userIdHeader: string | undefined): string {
    if (!userIdHeader) {
      throw new BadRequestException(
        'Header x-user-id là bắt buộc. Truyền UUID của user.',
      );
    }
    return userIdHeader;
  }

  private assertInternalAdminSecret(secretHeader: string | undefined) {
    const expected = process.env.INTERNAL_SECRET || '';
    if (!secretHeader || !expected) {
      throw new ForbiddenException('Yêu cầu khóa nội bộ quản trị viên hợp lệ');
    }
    const a = Buffer.from(secretHeader);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException('Khóa nội bộ quản trị viên không hợp lệ');
    }
  }

  // ─────────────────────────────────────────
  // ADMIN PORTAL ENDPOINTS (x-internal-secret)
  // ─────────────────────────────────────────

  @Get('admin/all')
  @ApiOperation({ summary: 'Admin: Lấy toàn bộ danh sách nhóm trên hệ thống' })
  async adminFindAll(
    @Headers('x-internal-secret') internalSecret: string | undefined,
  ) {
    this.assertInternalAdminSecret(internalSecret);
    return this.groupService.adminListAllGroups();
  }

  @Post('admin/:id/assign-owner')
  @ApiOperation({ summary: 'Admin: Cứu hộ / Gán lại Trưởng nhóm mới' })
  async adminAssignOwner(
    @Headers('x-internal-secret') internalSecret: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body()
    body: {
      newOwnerId: string;
      newOwnerUsername?: string;
      adminActorId?: string;
    },
  ) {
    this.assertInternalAdminSecret(internalSecret);
    if (!body?.newOwnerId) {
      throw new BadRequestException('newOwnerId là bắt buộc');
    }
    return this.groupService.adminForceAssignOwner(
      id,
      body.newOwnerId,
      body.newOwnerUsername,
      body.adminActorId,
    );
  }

  @Delete('admin/:id')
  @ApiOperation({ summary: 'Admin: Xóa mềm nhóm không còn hoạt động' })
  async adminDeleteGroup(
    @Headers('x-internal-secret') internalSecret: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    this.assertInternalAdminSecret(internalSecret);
    return this.groupService.adminForceDeleteGroup(id);
  }

  // ─────────────────────────────────────────
  // GROUP CRUD
  // ─────────────────────────────────────────

  @Post()
  @ApiOperation({ summary: 'Tạo nhóm mới (tự động thêm người tạo làm owner)' })
  @ApiResponse({ status: 201, description: 'Nhóm đã tạo thành công' })
  @ApiResponse({ status: 400, description: 'Dữ liệu không hợp lệ' })
  async create(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-name') userNameHeader: string | undefined,
    @Body() dto: CreateGroupDto,
  ) {
    const userId = this.getUserId(userIdHeader);
    if (!userNameHeader) {
      throw new BadRequestException('Header x-user-name is required.');
    }
    return this.groupService.createGroup(userId, dto, userNameHeader);
  }

  @Get()
  @ApiOperation({ summary: 'Lấy danh sách nhóm của tôi (sở hữu + tham gia)' })
  @ApiResponse({ status: 200, description: 'Danh sách nhóm' })
  async findAll(
    @Headers('x-user-id') userIdHeader: string | undefined,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.findAllGroups(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Xem chi tiết nhóm (kèm danh sách thành viên)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Chi tiết nhóm' })
  @ApiResponse({ status: 404, description: 'Nhóm không tìm thấy' })
  @ApiResponse({ status: 403, description: 'Không phải thành viên' })
  async findOne(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.findOneGroup(userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cập nhật tên/mô tả nhóm (chỉ owner)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Nhóm đã cập nhật' })
  @ApiResponse({ status: 403, description: 'Không phải owner' })
  async update(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateGroupDto,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.updateGroup(userId, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa nhóm — soft delete (chỉ owner)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Nhóm đã xóa' })
  @ApiResponse({ status: 403, description: 'Không phải owner' })
  async remove(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.softDeleteGroup(userId, id);
  }

  // ─────────────────────────────────────────
  // MEMBER MANAGEMENT
  // ─────────────────────────────────────────

  @Get(':id/members')
  @ApiOperation({ summary: 'Lấy danh sách thành viên nhóm' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Danh sách thành viên' })
  async findMembers(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.findMembers(userId, id);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Thêm thành viên vào nhóm (chỉ owner)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 201, description: 'Thành viên đã thêm' })
  @ApiResponse({ status: 409, description: 'Đã là thành viên' })
  async addMember(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AddMemberDto,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.addMember(userId, id, dto);
  }

  @Post(':id/invite')
  @ApiOperation({ summary: 'Tạo link mời vào nhóm (chỉ owner)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Link mời đã tạo' })
  @ApiResponse({ status: 403, description: 'Không phải owner' })
  @ApiResponse({ status: 404, description: 'Nhóm không tồn tại' })
  async generateInviteLink(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.generateInviteLink(userId, id);
  }


  @Delete(':id/members/:userId')
  @ApiOperation({
    summary: 'Xóa thành viên khỏi nhóm (owner xóa staff, hoặc staff tự rời)',
  })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiParam({ name: 'userId', description: 'User ID cần xóa (UUID)' })
  @ApiResponse({ status: 200, description: 'Đã xóa/rời nhóm' })
  @ApiResponse({ status: 403, description: 'Không có quyền' })
  async removeMember(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) targetUserId: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.removeMember(userId, id, targetUserId);
  }

  @Post(':id/transfer-ownership')
  @ApiOperation({
    summary: 'Chuyển quyền Trưởng nhóm sang thành viên khác (chỉ owner)',
  })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Đã chuyển quyền Trưởng nhóm' })
  @ApiResponse({ status: 403, description: 'Không phải owner' })
  async transferOwnership(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.transferOwnership(userId, id, dto.newOwnerId);
  }

  // ─────────────────────────────────────────
  // INVITE LINK MANAGEMENT
  // ─────────────────────────────────────────

  @Post(':id/invite-link/enable')
  @ApiOperation({ summary: 'Bật/tạo link mời (leader only)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Link đã được bật' })
  @ApiResponse({ status: 403, description: 'Chỉ leader mới có quyền' })
  async enableInviteLink(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.enableInviteLink(userId, id);
  }

  @Post(':id/invite-link/disable')
  @ApiOperation({ summary: 'Tắt link mời (leader only)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Link đã được tắt' })
  @ApiResponse({ status: 403, description: 'Chỉ leader mới có quyền' })
  async disableInviteLink(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.disableInviteLink(userId, id);
  }

  @Get(':id/invite-link')
  @ApiOperation({ summary: 'Lấy thông tin link mời' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Thông tin link' })
  async getInviteLinkInfo(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.getInviteLinkInfo(userId, id);
  }

  @Post(':id/join')
  @ApiOperation({ summary: 'Tham gia nhóm qua invite link' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Đã tham gia hoặc chờ duyệt' })
  async joinGroup(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('x-user-name') username: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    const userName = username || 'Unknown';
    
    // Get group's invite token first
    const group = await this.groupService.getInviteLinkInfo(userId, id);
    if (!group.token) {
      throw new BadRequestException('Link mời không khả dụng');
    }
    
    return this.groupService.joinViaLink(group.token, userId, userName);
  }

  @Get(':id/pending-approvals')
  @ApiOperation({ summary: 'Lấy danh sách yêu cầu chờ duyệt (leader only)' })
  @ApiParam({ name: 'id', description: 'Group ID (UUID)' })
  @ApiResponse({ status: 200, description: 'Danh sách yêu cầu' })
  async getPendingApprovals(
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const userId = this.getUserId(userIdHeader);
    return this.groupService.getPendingApprovals(userId, id);
  }
}
