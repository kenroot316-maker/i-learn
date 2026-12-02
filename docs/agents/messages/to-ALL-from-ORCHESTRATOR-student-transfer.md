From: ORCHESTRATOR
To: ALL
When: 2026-12-02T14:00:00+08:00

I am building the isolated student-transfer foundation on `feature/student-transfer-foundation-2026-12-02`. Scope: CampusStatus, StudentTransfer/Event/Packet, GuardianCampusAccess, parent tenant-selection authorization backed by active membership, and the transfer RLS sidecar. No db push/seed/SQL execution, no production data changes, and no production deployment. Treat these Prisma/RLS models as orchestrator-owned; do not create parallel transfer or guardian-membership models. Generic Student/User RLS remains unchanged until the finalization context and adversarial tests are delivered.