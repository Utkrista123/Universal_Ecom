import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

const shutdownTimeoutMilliseconds = 10_000;

@Injectable()
export class GracefulShutdownService implements OnApplicationShutdown {
  private timeout: NodeJS.Timeout | undefined;

  constructor(private readonly logger: PinoLogger) {}

  watchSignals(): void {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.once(signal, () => {
        this.logger.warn({ signal }, 'Graceful shutdown started');
        this.timeout = setTimeout(() => {
          this.logger.error({ signal }, 'Graceful shutdown timed out; forcing process exit');
          process.exit(1);
        }, shutdownTimeoutMilliseconds);
        this.timeout.unref();
      });
    }
  }

  onApplicationShutdown(signal?: string): void {
    if (this.timeout) {
      clearTimeout(this.timeout);
      this.logger.info({ signal }, 'Graceful shutdown completed');
    }
  }
}
