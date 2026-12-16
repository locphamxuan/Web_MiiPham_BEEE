import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: Record<string, unknown> = { code: 'INTERNAL_ERROR', message: 'Đã có lỗi xảy ra, vui lòng thử lại sau' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      body = typeof r === 'string' ? { code: HttpStatus[status], message: r } : { code: HttpStatus[status], ...(r as object) };
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        body = { code: 'DUPLICATE', message: 'Dữ liệu đã tồn tại', target: exception.meta?.target };
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        body = { code: 'NOT_FOUND', message: 'Không tìm thấy dữ liệu' };
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        body = { code: 'FOREIGN_KEY', message: 'Dữ liệu đang được tham chiếu hoặc không tồn tại' };
      }
    }

    if (status >= 500) this.logger.error({ err: exception, reqId: req.id }, 'Unhandled error');
    res.status(status).json({ ...body, statusCode: status, requestId: req.id });
  }
}
