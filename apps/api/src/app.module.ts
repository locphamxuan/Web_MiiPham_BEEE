import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { requestContextMiddleware } from './common/context/request-context.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { GoodsReceiptsModule } from './modules/goods-receipts/goods-receipts.module.js';
import { SuppliersModule } from './modules/suppliers/suppliers.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { CmsModule } from './modules/cms/cms.module.js';
import { SocialModule } from './modules/social/social.module.js';
import { AdsModule } from './modules/ads/ads.module.js';


const LOG_LEVEL = { production: 'info', test: 'silent', development: 'debug' } as const;
@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: LOG_LEVEL[env().NODE_ENV],
        genReqId: (req, res) => {
          const id = (req.headers['x-request-id'] as string) || randomUUID();
          res.setHeader('x-request-id', id);
          return id;
        },
        // NFR-08: never log credentials or tokens
        redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.token'],
        transport: env().NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
        autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      },
    }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 300 }], skipIf: () => env().NODE_ENV === 'test' }),
    // Without ScheduleModule the @Cron decorators are inert metadata.
    ...(env().SCHEDULER_ENABLED ? [ScheduleModule.forRoot()] : []),
    PrismaModule,
    AuditModule,
    NotificationsModule,
    AuthModule,
    InventoryModule,
    CatalogModule,
    GoodsReceiptsModule,
    SuppliersModule,
    MediaModule,
    SettingsModule,
    OrdersModule,
    StaffModule,
    DashboardModule,
    CmsModule,
    SocialModule,
    AdsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(requestContextMiddleware).forRoutes('*path');
  }
}
