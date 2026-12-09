import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';

// Serverless entry (Vercel function): the Nest app is created once per warm instance and reused.
let appPromise: Promise<INestApplication> | undefined;

async function getApp() {
  appPromise ??= (async () => {
    const app = await NestFactory.create(AppModule, { bufferLogs: true });
    configureApp(app);
    await app.init();
    return app;
  })().catch((err) => {
    appPromise = undefined;
    throw err;
  });
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getApp();
  const express = app.getHttpAdapter().getInstance() as (req: IncomingMessage, res: ServerResponse) => void;
  express(req, res);
}
