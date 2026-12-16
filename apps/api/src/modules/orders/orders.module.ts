import { Module } from '@nestjs/common';
import { LineResolverService } from './line-resolver.service.js';
import { CustomersService } from './customers.service.js';
import { OrdersService } from './orders.service.js';
import { RfqService } from './rfq.service.js';
import { StoreOrdersController } from './store-orders.controller.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { AdminRfqsController } from './admin-rfqs.controller.js';
import { AdminCustomersController } from './admin-customers.controller.js';

@Module({
  providers: [LineResolverService, CustomersService, OrdersService, RfqService],
  controllers: [StoreOrdersController, AdminOrdersController, AdminRfqsController, AdminCustomersController],
  exports: [OrdersService, RfqService],
})
export class OrdersModule {}
