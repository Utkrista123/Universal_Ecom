import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/require-permission.decorator.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { StaffRoute } from '../../common/tenancy/route-scope.decorators.js';

const staffExampleResponse = z.strictObject({
  storeId: z.string().uuid(),
  role: z.enum(['OWNER', 'ADMIN', 'STAFF']).nullable(),
  isPlatformAdmin: z.boolean(),
});

@ApiTags('staff')
@ApiSecurity('StaffBearer')
@Controller('staff')
export class StaffExampleController {
  constructor(private readonly context: TenantContextService) {}

  @Get('example')
  @StaffRoute()
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: staffExampleResponse })
  // TODO: Remove when real staff routes arrive in Phase 6 (catalog).
  example(): z.output<typeof staffExampleResponse> {
    const store = this.context.requireStore();
    const staff = this.context.requireStaff();
    return {
      storeId: store.id,
      role: staff.role,
      isPlatformAdmin: staff.isPlatformAdmin,
    };
  }
}
