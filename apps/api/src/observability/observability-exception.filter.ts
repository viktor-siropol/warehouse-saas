import { httpFields, publicFailure } from '../privacy/safe-observability.js';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from "@nestjs/common";

import { HttpAdapterHost } from "@nestjs/core";

import type { RequestWithId } from "./request-with-id.type.js";

@Injectable()
@Catch()
export class ObservabilityExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("HTTP");

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(
    exception: unknown,

    host: ArgumentsHost,
  ): void {
    const http = host.switchToHttp();

    const request = http.getRequest<RequestWithId>();

    const response = http.getResponse();

    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const event = {
      event: statusCode >= 500 ? 'http_request_failed' : 'http_request_rejected',
      ...httpFields(request),
      statusCode,
    };
    if (statusCode >= 500) this.logger.error(event);
    else this.logger.warn(event);

    const details = exception instanceof HttpException && statusCode < 500 ? exception.getResponse() : null;
    this.httpAdapterHost.httpAdapter.reply(response, publicFailure(statusCode, details), statusCode);
  }
}
