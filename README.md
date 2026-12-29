# tms-group

Group, membership, and invitation microservice for **VNH-TMS**, built with **NestJS**, **Prisma 7**, and **PostgreSQL 16**.

## Key Features

- **Group & Member Lifecycle:** Create/manage groups, member roles, invite links, username invitations, leader approvals, and atomic ownership transfers.
- **Race-Condition-Safe Invitations:** Uses conditional `updateMany` (`where: { status: 'pending' }`) inside Prisma transactions to prevent duplicate accepts and handles re-invitation unique constraint cleanup (`uq_active_invitation`).
- **Event Publisher:** Publishes domain events (`group.member.added`, `group.member.removed`, `group.ownership.transferred`) over Redis 7 Pub/Sub so `tms-task` and `tms-chat` stay synchronized.
- **Internal Admin Support:** Exposes secret-protected endpoints (`x-internal-secret`) for listing groups, rescuing orphaned owners, and cleaning up inactive groups from `tms-admin`.

## Tech Stack

- NestJS, TypeScript
- Prisma `^7.8.0`, PostgreSQL `16` (`tms_group` DB)
- Redis `7` (`ioredis`)

## Local Development

```bash
cp .env.example .env         # Set DATABASE_URL, REDIS_URL, KEYCLOAK_*, INTERNAL_SERVICE_SECRET
pnpm install
pnpm prisma generate
pnpm start:dev               # Runs on http://localhost:3020
```

## CI/CD

GitHub Actions builds and pushes the Docker image on pushes to `develop` and `main` (`concurrency` enabled, PR checks scoped to `main`).
