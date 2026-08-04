-- Add invite link fields to groups table
ALTER TABLE "groups"
ADD COLUMN "invite_link_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "invite_link_token" VARCHAR(64),
ADD COLUMN "invite_link_updated_at" TIMESTAMP(3);

-- Add unique constraint for invite_link_token
CREATE UNIQUE INDEX "groups_invite_link_token_key" ON "groups"("invite_link_token") WHERE "invite_link_token" IS NOT NULL;

-- Add invite link fields to group_invitations table
ALTER TABLE "group_invitations"
ADD COLUMN "invitation_type" VARCHAR(20) NOT NULL DEFAULT 'direct',
ADD COLUMN "requires_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "approved_by" UUID,
ADD COLUMN "approved_at" TIMESTAMP(3);

-- Update status column to support new values (no ALTER needed, just documentation)
-- New status values: 'pending', 'pending_approval', 'approved', 'accepted', 'rejected', 'rejected_by_leader', 'expired'

-- Add index for pending approvals
CREATE INDEX "idx_invitations_pending_approval" ON "group_invitations"("group_id", "status") WHERE "status" = 'pending_approval';

-- Add index for invitation type
CREATE INDEX "idx_invitations_type" ON "group_invitations"("invitation_type");