import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

@Controller('health')
export class HealthController {
  @Get('live')
  @SkipThrottle()
  getLiveness(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
