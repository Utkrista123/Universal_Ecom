import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { TenantDbService } from '../../infra/database/tenant-db.service.js';
import { CatalogPurchasingService, RestockFailure } from '../catalog/catalog-purchasing.service.js';
import { OrderReadService, orderNotFound } from './order-read.service.js';
import { assertTransition, InvalidOrderTransition } from './order-state-machine.js';
import type { FulfilmentBody, StaffOrderResponse } from './order-read.schemas.js';

@Injectable()
export class OrderManagementService {
  private readonly logger = new Logger(OrderManagementService.name);
  constructor(
    private readonly db: TenantDbService,
    private readonly tenant: TenantContextService,
    private readonly auth: AuthContextService,
    private readonly catalog: CatalogPurchasingService,
    private readonly reads: OrderReadService,
  ) {}

  async changeFulfilment(orderId: string, body: FulfilmentBody): Promise<StaffOrderResponse> {
    const staff = this.auth.requireStaff();
    try {
      return await this.db.transaction(
        async (tx) => {
          const order = await tx.order.findFirst({
            where: { id: orderId },
            select: {
              fulfilmentStatus: true,
              orderItems: { select: { variantId: true, quantity: true } },
            },
          });
          if (!order) throw orderNotFound();
          assertTransition(order.fulfilmentStatus, body.status);
          const changed = await tx.order.updateMany({
            where: { id: orderId, fulfilmentStatus: order.fulfilmentStatus },
            data: {
              fulfilmentStatus: body.status,
              cancelledAt: body.status === 'CANCELLED' ? new Date() : null,
            },
          });
          if (changed.count !== 1)
            throw new ConflictException('Order state changed', {
              errorCode: 'ORDER_STATE_CHANGED',
            });
          if (body.status === 'CANCELLED') await this.catalog.incrementStock(order.orderItems, tx);
          await tx.orderEvent.create({
            data: {
              storeId: this.tenant.requireStore().id,
              orderId,
              type: 'STATUS_CHANGED',
              fromFulfilmentStatus: order.fulfilmentStatus,
              toFulfilmentStatus: body.status,
              actorType: 'STAFF',
              actorId: staff.userId,
              note: body.note ?? null,
            },
          });
          return this.reads.getStaff(orderId, tx);
        },
        { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 },
      );
    } catch (error) {
      if (error instanceof InvalidOrderTransition)
        throw new ConflictException(error.message, { errorCode: 'INVALID_ORDER_TRANSITION' });
      if (error instanceof RestockFailure) {
        this.logger.error({ orderId, variantId: error.variantId }, 'Order restock failed');
        throw new ServiceUnavailableException('Order restock failed', {
          errorCode: 'RESTOCK_FAILED',
        });
      }
      throw error;
    }
  }
}
