import { BadRequestException, Body, ConflictException, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { IsOptional, IsString } from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { PrismaService } from '../../common/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

export class CreateStudentDto {
  @IsString()
  firstName!: string;

  @IsString()
  lastName!: string;

  @IsOptional()
  @IsString()
  lrn?: string;
}

/**
 * M3 slice: students are the first campus-scoped (tenant) resource. Reads and
 * writes go through withTenant() so PostgreSQL RLS enforces isolation — see
 * scripts/db/001-rls.sql and docs/04 §2.
 */
@Controller('students')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  // ACCOUNTING needs the learner list to record payments and raise assessments
  // against the right student — without it the finance office's student picker
  // 403s for the one role that lives in the finance portal (found 2026-10-15).
  @Roles(
    Role.SUPER_ADMIN,
    Role.CAMPUS_ADMIN,
    Role.REGISTRAR,
    Role.PRINCIPAL,
    Role.DEAN,
    Role.ACCOUNTING,
  )
  list() {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, (tx) =>
      tx.student.findMany({
        include: { person: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    );
  }

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR)
  create(@Body() dto: CreateStudentDto) {
    const campusId = requireTenantCampusId();
    return withTenant(this.prisma, campusId, async (tx) => {
      const person = await tx.person.create({
        data: { firstName: dto.firstName, lastName: dto.lastName },
      });
      // LRN is globally unique. A collision can originate in another campus,
      // where RLS intentionally hides the existing learner; translate the DB
      // constraint into a safe conflict instead of leaking a raw 500.
      const lrn = dto.lrn?.trim() || null;
      try {
        return await tx.student.create({
          data: { personId: person.id, campusId, lrn },
          include: { person: true },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException('That LRN already belongs to another learner.');
        }
        throw error;
      }
    });
  }
}
