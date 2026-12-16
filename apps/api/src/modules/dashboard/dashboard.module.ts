import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service.js';
import { ExportService } from './export.service.js';
import { DashboardController } from './dashboard.controller.js';

@Module({ providers: [DashboardService, ExportService], controllers: [DashboardController] })
export class DashboardModule {}
