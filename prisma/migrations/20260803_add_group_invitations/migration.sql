pp-- CreateTable: group_invitations
CREATE TABLE "group_invitations" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "group_id" UUID NOT NULL,
    "group_name" VARCHAR(255) NOT NULL,
    "inviter_id" UUID NOT NULL,
    "inviter_name" VARCHAR(255) NOT NULL,
    "invitee_id" UUID NOT NULL,
    "invitee_name" VARCHAR(255) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "group_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_active_invitation" ON "group_invitations"("group_id", "invitee_id", "status");

-- CreateIndex
CREATE INDEX "idx_invitations_invitee_status" ON "group_invitations"("invitee_id", "status");

-- CreateIndex
CREATE INDEX "idx_invitations_group" ON "group_invitations"("group_id");

-- CreateIndex
CREATE INDEX "idx_invitations_expires" ON "group_invitations"("expires_at");

-- AddForeignKey
ALTER TABLE "group_invitations" ADD CONSTRAINT "group_invitations_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;