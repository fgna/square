import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { calendarSafePath, logPath } from '../../calendar/calendar-log-path';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    const safePath = calendarSafePath(request.url);
    if (status >= 500) {
      this.logger.error(
        `${request.method} ${logPath(request.url)} — ${status} — requestId=${request.id}`,
        // Prisma errors can include the raw token in their query arguments.
        safePath !== request.url ? 'Calendar feed failure' : exception instanceof Error ? exception.stack : String(exception),
      );
    }

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: safePath,
      requestId: request.id,
      ...(typeof message === 'string' ? { message } : (message as object)),
    });
  }
}
