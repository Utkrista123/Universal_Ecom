import { Controller, Get, Req } from '@nestjs/common';
import { ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import type { Request } from 'express';
import { DatabaseHealthIndicator } from './database-health.indicator.js';
import { GlobalRoute } from '../../common/tenancy/route-scope.decorators.js';

@Controller('health')
@ApiTags('health')
@GlobalRoute()
export class HealthController {
  constructor(private readonly databaseHealth: DatabaseHealthIndicator) {}

  @Get('live')
  @SkipThrottle()
  @ApiOkResponse({ standardSchema: z.object({ status: z.literal('ok') }) })
  getLiveness(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @SkipThrottle()
  @ApiOkResponse({
    standardSchema: z.object({
      status: z.literal('ok'),
      checks: z.object({ database: z.literal('up') }),
    }),
    description: 'The API and its required database are ready.',
  })
  @ApiResponse({
    status: 503,
    description: 'The API is not ready.',
    schema: {
      type: 'object',
      properties: {
        error: {
          type: 'object',
          required: ['code', 'message', 'requestId'],
          properties: {
            code: { type: 'string', example: 'SERVICE_UNAVAILABLE' },
            message: { type: 'string', example: 'Service is not ready.' },
            requestId: { type: 'string' },
          },
        },
      },
    },
  })
  async getReadiness(
    @Req() request: Request,
  ): Promise<{ status: 'ok'; checks: { database: 'up' } }> {
    const requestId = (request as Request & { id?: unknown }).id;
    await this.databaseHealth.check(typeof requestId === 'string' ? requestId : 'unknown');
    return { status: 'ok', checks: { database: 'up' } };
  }
}
