import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../../config/env.js';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CustomerAuthGuard, OptionalCustomerGuard } from '../../common/guards/customer-auth.guard.js';
import { TokenService } from './token.service.js';
import { StaffAuthController } from './staff-auth.controller.js';
import { CustomerAuthController } from './customer-auth.controller.js';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({ secret: env().JWT_ACCESS_SECRET, signOptions: { expiresIn: env().JWT_ACCESS_TTL as never } }),
    }),
  ],
  providers: [TokenService, StaffAuthGuard, CustomerAuthGuard, OptionalCustomerGuard],
  controllers: [StaffAuthController, CustomerAuthController],
  exports: [JwtModule, TokenService, StaffAuthGuard, CustomerAuthGuard, OptionalCustomerGuard],
})
export class AuthModule {}
