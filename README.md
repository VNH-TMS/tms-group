# tms-group

[![NestJS](https://img.shields.io/badge/NestJS-11.x-E0234E?logo=nestjs&logoColor=white)](https://nestjs.com/)
[![Prisma](https://img.shields.io/badge/Prisma-7.8-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7%20Publisher-DC382D?logo=redis&logoColor=white)](https://redis.io/)

Group, membership, invitation, and domain event publishing microservice for **VNH-TMS**.

---

## Architecture

```mermaid
flowchart LR
    CL["tms-client / tms-admin"] -->|REST| GR["tms-group (:3020)\nNestJS + Prisma 7"]
    GR --> DB[("PostgreSQL 16\ntms_group")]
    GR -->|"Publish events"| RD["Redis 7 Pub/Sub"]
    RD --> TA["tms-task"]
    RD --> CH["tms-chat"]
```

## Core Capabilities

| Feature | Implementation Highlights |
| :--- | :--- |
| **Group Lifecycle** | Create/manage groups, membership lists, roles, and atomic leadership transfers. |
| **Invitations & Links** | Username invitations, shareable invite links, and leader approval workflows. |
| **Concurrency Safety** | Atomic `updateMany` (`where: { status: 'pending' }`) inside Prisma transactions prevents double-accept race conditions; cleans prior accepted rows for `uq_active_invitation` on re-invite. |
| **Domain Event Publisher** | Publishes `group.member.added`, `group.member.removed`, and `group.ownership.transferred` over Redis 7 Pub/Sub to keep `tms-task` and `tms-chat` in sync. |
| **Admin Rescue Endpoints** | Protected by `x-internal-secret` for listing groups, rescuing orphaned owners, and removing inactive groups from `tms-admin`. |

## Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string for `tms_group` |
| `REDIS_URL` | Redis 7 connection URL for publishing events |
| `NOTIFICATION_SERVICE_URL` | Internal `tms-notification` endpoint |
| `INTERNAL_SERVICE_SECRET` | Shared secret for internal API authentication |

## Local Development

```bash
cp .env.example .env
pnpm install
pnpm prisma generate
pnpm start:dev   # http://localhost:3020
```

## CI/CD

GitHub Actions builds and pushes Docker images to Docker Hub on pushes to `develop` and `main` (PR checks scoped to `main`, with `concurrency` enabled).
