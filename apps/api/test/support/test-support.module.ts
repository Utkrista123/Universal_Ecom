import { Body, Controller, Get, HttpCode, HttpStatus, Module, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';

const echoSchema = z.strictObject({
  name: z.string().trim().min(1).max(50),
  quantity: z.number().int().min(1).max(100),
});

@ApiTags('_e2e')
@Controller('_test')
class TestSupportController {
  @Post('echo')
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'quantity'],
      additionalProperties: false,
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 50 },
        quantity: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['name', 'quantity'],
      properties: {
        name: { type: 'string' },
        quantity: { type: 'integer' },
      },
    },
  })
  echo(
    @Body({ schema: echoSchema }) body: z.output<typeof echoSchema>,
  ): z.output<typeof echoSchema> {
    return body;
  }

  @Get('limited')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOkResponse({ schema: { type: 'object', properties: { ok: { type: 'boolean' } } } })
  getLimited(): { ok: true } {
    return { ok: true };
  }

  @Get('boom')
  @ApiOkResponse({ schema: { type: 'object' } })
  boom(): never {
    throw new Error('password=hunter2 at /srv/app/secret.ts');
  }
}

@Module({ controllers: [TestSupportController] })
export class TestSupportModule {}
