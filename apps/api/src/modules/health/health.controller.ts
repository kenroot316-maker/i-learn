import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    let db = 'down';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = 'up';
    } catch {
      // Report db=down rather than failing the probe; orchestrator health
      // gating (readiness) comes with the K8s deployment in P1.
    }
    return {
      status: 'ok',
      service: 'i-learn-api',
      db,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    };
  }
}
