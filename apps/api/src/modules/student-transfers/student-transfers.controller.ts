import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  AcceptStudentTransferDto,
  AcknowledgeStudentTransferDto,
  CancelStudentTransferDto,
  CreateStudentTransferDto,
  ListStudentTransfersDto,
  TransferDecisionNoteDto,
} from './student-transfers.dto';
import { StudentTransfersService } from './student-transfers.service';

const TRANSFER_OFFICE_ROLES = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR] as const;

@Controller('student-transfers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudentTransfersController {
  constructor(private readonly transfers: StudentTransfersService) {}

  /** Minimal same-organization destination choices for this campus office. */
  @Get('destinations')
  @Roles(...TRANSFER_OFFICE_ROLES)
  destinations() {
    return this.transfers.destinations(requireTenantCampusId());
  }

  /** Source/destination offices see only transfer-ledger rows visible to this campus. */
  @Get()
  @Roles(...TRANSFER_OFFICE_ROLES)
  list(@Query() query: ListStudentTransfersDto) {
    return this.transfers.list(requireTenantCampusId(), query);
  }

  /** Parent inbox: pending consent requests for their own linked children. */
  @Get('guardian-pending')
  @Roles(Role.PARENT)
  guardianPending(@Req() req: { user: AuthUser }) {
    return this.transfers.guardianPending(requireTenantCampusId(), req.user);
  }

  @Get(':id')
  @Roles(...TRANSFER_OFFICE_ROLES)
  detail(@Param('id') id: string) {
    return this.transfers.detail(requireTenantCampusId(), id);
  }

  /** Linked parents may read a minimal consent summary for their own child. */
  @Get(':id/guardian-view')
  @Roles(Role.PARENT)
  guardianView(
    @Param('id') id: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.guardianView(requireTenantCampusId(), id, req.user);
  }

  /** Open a transfer request from the source campus registrar workspace. */
  @Post()
  @Roles(...TRANSFER_OFFICE_ROLES)
  request(
    @Body() dto: CreateStudentTransferDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.request(requireTenantCampusId(), dto, req.user);
  }

  @Post(':id/source-release')
  @Roles(...TRANSFER_OFFICE_ROLES)
  sourceRelease(
    @Param('id') id: string,
    @Body() dto: TransferDecisionNoteDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.sourceRelease(requireTenantCampusId(), id, dto, req.user);
  }

  @Post(':id/accept')
  @Roles(...TRANSFER_OFFICE_ROLES)
  accept(
    @Param('id') id: string,
    @Body() dto: AcceptStudentTransferDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.accept(requireTenantCampusId(), id, dto, req.user);
  }

  @Post(':id/reject')
  @Roles(...TRANSFER_OFFICE_ROLES)
  reject(
    @Param('id') id: string,
    @Body() dto: TransferDecisionNoteDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.reject(requireTenantCampusId(), id, dto, req.user);
  }

  @Post(':id/cancel')
  @Roles(...TRANSFER_OFFICE_ROLES)
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelStudentTransferDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.cancel(requireTenantCampusId(), id, dto, req.user);
  }

  /** The authenticated parent acknowledges only their own linked child. */
  @Post(':id/guardian-acknowledge')
  @Roles(Role.PARENT)
  guardianAcknowledge(
    @Param('id') id: string,
    @Body() dto: AcknowledgeStudentTransferDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.transfers.guardianAcknowledge(requireTenantCampusId(), id, dto, req.user);
  }
}
