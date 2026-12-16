import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';
import { CodeService } from './code.service.js';
import { AuditController } from './audit.controller.js';

@Global()
@Module({ providers: [AuditService, CodeService], exports: [AuditService, CodeService], controllers: [AuditController] })
export class AuditModule {}
