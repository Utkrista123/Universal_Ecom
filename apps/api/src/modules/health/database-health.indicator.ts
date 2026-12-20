import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { DatabaseProbeService } from '../../infra/database/database-probe.service.js';
import { requestIdFromHeader } from '../../common/request-id.js';
import { scrubCredentialText } from '../../common/logging/error-log-scrubber.js';

@Injectable()
export class DatabaseHealthIndicator {
  private readonly logger = new Logger(DatabaseHealthIndicator.name);

  constructor(
    private readonly databaseProbe: DatabaseProbeService,
    private readonly healthIndicator: HealthIndicatorService,
  ) {}

  async check(requestId: string): Promise<void> {
    const result = await this.healthIndicator
      .check('database')
      .attempt(() => this.databaseProbe.checkConnection())
      .withTimeout(2000)
      .withSuccessData(() => ({}));
    const database = result.database;

    if (database.status === 'down') {
      this.logger.error(
        scrubCredentialText(database.message),
        undefined,
        `requestId=${requestIdFromHeader(requestId)}`,
      );
      throw new ServiceUnavailableException('Service is not ready.', {
        errorCode: 'SERVICE_UNAVAILABLE',
      });
    }
  }
}
