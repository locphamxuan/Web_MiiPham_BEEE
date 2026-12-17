import { INestApplication, ForbiddenException } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { Logger } from 'nestjs-pino';
import { env } from './config/env.js';
import { bigintReplacer } from './common/utils/bigint-json.js';

export function configureApp(app: INestApplication) {
  const origins = env().CORS_ORIGINS.split(',').map((o) => o.trim());
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: origins, credentials: true });
  // CSRF defence for cookie auth: state-changing requests from browsers must come from an allowed origin.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin && !origins.includes(origin)) {
      return next(new ForbiddenException({ code: 'BAD_ORIGIN', message: 'Origin không được phép' }));
    }
    next();
  });
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('trust proxy', env().TRUST_PROXY);
  expressApp.set('json replacer', bigintReplacer);

  if (env().NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('B2B Cosmetics API')
      .setDescription('REST API – store (public/customer) & admin (staff)')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }
}
