import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service.js';
import { MediaController } from './media.controller.js';

@Global()
@Module({ providers: [StorageService], controllers: [MediaController], exports: [StorageService] })
export class MediaModule {}
