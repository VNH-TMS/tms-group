import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Request,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { InvitationService } from './invitation.service.js';

// Placeholder guard - replace with actual JWT auth guard
@Controller('api/v1')
export class InvitationController {
  constructor(private readonly invitationService: InvitationService) {}

  /**
   * POST /api/v1/groups/:groupId/invitations
   * Send invitation to user (owner only)
   */
  @Post('groups/:groupId/invitations')
  @HttpCode(HttpStatus.CREATED)
  async sendInvitation(
    @Param('groupId') groupId: string,
    @Body()
    body: {
      inviteeId: string;
      inviteeName: string;
      message?: string;
    },
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;
    const username = req.user?.preferred_username || req.user?.username;

    if (!userId) {
      throw new Error('User ID not found in request. Please ensure authentication is working correctly.');
    }

    if (!username) {
      throw new Error('Username not found in request. Please ensure authentication is working correctly.');
    }

    const invitation = await this.invitationService.createInvitation(
      groupId,
      userId,
      username,
      body.inviteeId,
      body.inviteeName,
      body.message,
    );

    // TODO: Call tms-notification service to create notification
    // await this.notificationClient.createNotification({
    //   userId: body.inviteeId,
    //   triggerType: 'GROUP_INVITATION',
    //   title: `${username} invited you to join a group`,
    //   message: `${username} invited you to join "${invitation.groupName}"`,
    //   link: '/dashboard/invitations',
    //   entityType: 'group',
    //   entityId: groupId,
    //   actorId: userId,
    // });

    return {
      message: 'Invitation sent successfully',
      data: invitation,
    };
  }

  /**
   * GET /api/v1/users/:userId/invitations
   * Get all invitations for a user
   */
  @Get('users/:userId/invitations')
  async getUserInvitations(
    @Param('userId') userId: string,
    @Request() req: any,
    @Query('includePast') includePast?: string,
  ) {
    // Verify user can only see their own invitations
    const requesterId = req.user?.sub || req.user?.id;
    if (requesterId !== userId) {
      throw new Error('Forbidden: Cannot view other users invitations');
    }

    const invitations = await this.invitationService.getUserInvitations(
      userId,
      includePast === 'true',
    );

    return {
      data: invitations,
      count: invitations.length,
    };
  }

  /**
   * GET /api/v1/groups/:groupId/invitations
   * List all invitations for a group (owner only)
   */
  @Get('groups/:groupId/invitations')
  async getGroupInvitations(
    @Param('groupId') groupId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;

    const invitations = await this.invitationService.getGroupInvitations(
      groupId,
      userId,
    );

    return {
      data: invitations,
      count: invitations.length,
    };
  }

  /**
   * POST /api/v1/invitations/:invitationId/accept
   * Accept an invitation
   */
  @Post('invitations/:invitationId/accept')
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(
    @Param('invitationId') invitationId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;

    const result = await this.invitationService.acceptInvitation(
      invitationId,
      userId,
    );

    return {
      message: 'Invitation accepted successfully',
      data: result,
    };
  }

  /**
   * POST /api/v1/invitations/:invitationId/reject
   * Reject an invitation
   */
  @Post('invitations/:invitationId/reject')
  @HttpCode(HttpStatus.OK)
  async rejectInvitation(
    @Param('invitationId') invitationId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;

    const result = await this.invitationService.rejectInvitation(
      invitationId,
      userId,
    );

    return {
      message: 'Invitation rejected',
      data: result,
    };
  }

  /**
   * DELETE /api/v1/invitations/:invitationId
   * Cancel an invitation (owner only)
   */
  @Delete('invitations/:invitationId')
  @HttpCode(HttpStatus.OK)
  async cancelInvitation(
    @Param('invitationId') invitationId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;

    const result = await this.invitationService.cancelInvitation(
      invitationId,
      userId,
    );

    return {
      message: 'Invitation cancelled',
      data: result,
    };
  }

  /**
   * POST /api/v1/invitations/expire-old (cron job endpoint)
   * Expire old pending invitations
   */
  @Post('invitations/expire-old')
  @HttpCode(HttpStatus.OK)
  async expireOldInvitations() {
    const result = await this.invitationService.expireOldInvitations();

    return {
      message: 'Expired old invitations',
      data: result,
    };
  }

  /**
   * POST /api/v1/invitations/:invitationId/approve
   * Approve a pending invitation (leader only)
   */
  @Post('invitations/:invitationId/approve')
  @HttpCode(HttpStatus.OK)
  async approveInvitation(
    @Param('invitationId') invitationId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;
    const result = await this.invitationService.approveInvitation(
      invitationId,
      userId,
    );

    return {
      message: result.message,
      data: result.invitation,
    };
  }

  /**
   * POST /api/v1/invitations/:invitationId/reject-by-leader
   * Reject a pending invitation (leader only)
   */
  @Post('invitations/:invitationId/reject-by-leader')
  @HttpCode(HttpStatus.OK)
  async rejectByLeader(
    @Param('invitationId') invitationId: string,
    @Body() body: { reason?: string },
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id;
    const result = await this.invitationService.rejectByLeader(
      invitationId,
      userId,
      body.reason,
    );

    return {
      message: result.message,
    };
  }
}
