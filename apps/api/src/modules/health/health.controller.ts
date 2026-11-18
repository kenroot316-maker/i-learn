import {
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /** Backwards-compatible readiness endpoint used by deployment monitors. */
  @Get()
  check() {
    return this.readiness();
  }

  /** Explicit readiness endpoint: HTTP 503 means the API cannot serve DB work. */
  @Get('ready')
  ready() {
    return this.readiness();
  }

  /** Liveness is process-only and remains healthy during a transient DB outage. */
  @Get('live')
  live() {
    return {
      status: 'ok',
      service: 'i-learn-api',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  }

  private async readiness() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'i-learn-api',
        db: 'down',
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ok',
      service: 'i-learn-api',
      db: 'up',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  }
}
