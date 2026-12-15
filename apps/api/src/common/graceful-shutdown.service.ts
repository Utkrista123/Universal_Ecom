import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';

const shutdownTimeoutMilliseconds = 10_000;

@Injectable()
export class GracefulShutdownService implements OnApplicationShutdown {
  private timeout: NodeJS.Timeout | undefined;
  private readonly logger = new Logger(GracefulShutdownService.name);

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
      this.logger.log({ signal }, 'Graceful shutdown completed');
    }
  }
}
