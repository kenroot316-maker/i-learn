import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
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
    Role.FACULTY,
    Role.ACCOUNTING,
  )
  list(@Query('q') query?: string) {
    const campusId = requireTenantCampusId();
    const search = query?.trim().slice(0, 100) ?? '';
    const terms = search.split(/\s+/).filter(Boolean);
    const nameMatch: Prisma.StudentWhereInput = terms.length > 1
      ? {
          AND: terms.map((term) => ({
            OR: [
              { person: { is: { firstName: { contains: term, mode: 'insensitive' } } } },
              { person: { is: { lastName: { contains: term, mode: 'insensitive' } } } },
            ],
          })),
        }
      : {
          OR: [
            { person: { is: { firstName: { contains: search, mode: 'insensitive' } } } },
            { person: { is: { lastName: { contains: search, mode: 'insensitive' } } } },
          ],
        };
    const where: Prisma.StudentWhereInput | undefined = search
      ? {
          OR: [
            { lrn: { contains: search, mode: 'insensitive' } },
            nameMatch,
          ],
        }
      : undefined;
    // Keep the legacy bounded directory response for existing clients. Supplying
    // q searches the whole campus-scoped student set before applying the same cap.
    return withTenant(this.prisma, campusId, (tx) =>
      tx.student.findMany({
        where,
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
      return tx.student.create({
        data: { personId: person.id, campusId, lrn: dto.lrn },
        include: { person: true },
      });
    });
  }
}
