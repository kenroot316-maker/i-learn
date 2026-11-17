import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { MediaModule } from '../media/media.module';
import { AdmissionsController } from './admissions.controller';
import { AdmissionsPublicController } from './admissions.public.controller';
import { AdmissionsPublicService } from './admissions.public.service';
import { AdmissionsService } from './admissions.service';

/**
 * M4 admissions — the public intake portal and the registrar review desk.
 *
 * Two controllers, deliberately different trusts:
 *   - AdmissionsPublicController mounts the ONLY no-account surface in the
 *     product (the token headers are the credentials; the rate limiter and the
 *     one-404 rule are its guards). It must never gain an auth guard.
 *   - AdmissionsController is the registrar desk behind JwtAuthGuard + Roles.
 *
 * MediaModule is imported because applicant uploads are MediaAssets — the same
 * storage, sniffing and signed-read pipeline, widened to PDFs in
 * admissions.documents.ts rather than reimplemented.
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule, MediaModule],
  controllers: [AdmissionsPublicController, AdmissionsController],
  providers: [AdmissionsPublicService, AdmissionsService],
  exports: [AdmissionsPublicService],
})
export class AdmissionsModule {}
