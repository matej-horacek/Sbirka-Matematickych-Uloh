import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@matematika/contracts';

/**
 * The only way services report an expected failure. The global filter turns it
 * into an RFC 9457 `ErrorDetails` body with the matching `code`.
 */
export class ApiError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    readonly detail: string,
    /** Extra response headers, e.g. Retry-After on a 429. The error filter sends them. */
    readonly headers: Record<string, string> = {},
  ) {
    super(detail, status);
  }

  static badRequest(detail: string) {
    return new ApiError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, detail);
  }

  static unauthorized(detail = 'You are not logged in.', code: ErrorCode = ErrorCode.UNAUTHENTICATED) {
    return new ApiError(HttpStatus.UNAUTHORIZED, code, detail);
  }

  static forbidden(detail = 'You are not allowed to perform this action.', code: ErrorCode = ErrorCode.FORBIDDEN) {
    return new ApiError(HttpStatus.FORBIDDEN, code, detail);
  }

  static notFound(detail = 'The resource you are looking for was not found.', code: ErrorCode = ErrorCode.NOT_FOUND) {
    return new ApiError(HttpStatus.NOT_FOUND, code, detail);
  }

  /** 412: the If-Match header (optimistic lock on DELETE) does not match. */
  static preconditionFailed(code: ErrorCode, detail: string) {
    return new ApiError(HttpStatus.PRECONDITION_FAILED, code, detail);
  }

  static conflict(code: ErrorCode, detail: string) {
    return new ApiError(HttpStatus.CONFLICT, code, detail);
  }

  static unsupportedMediaType(detail: string) {
    return new ApiError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, ErrorCode.UNSUPPORTED_MEDIA_TYPE, detail);
  }

  static fileTooLarge(detail: string) {
    return new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCode.FILE_TOO_LARGE, detail);
  }

  /** 410: the thing existed but is gone for good (a revoked or expired link). */
  static gone(code: ErrorCode, detail: string) {
    return new ApiError(HttpStatus.GONE, code, detail);
  }

  /** 429 with Retry-After (whole seconds, at least 1). */
  static tooManyRequests(retryAfterSeconds: number, detail = 'Too many attempts. Try again later.') {
    const seconds = String(Math.max(1, Math.ceil(retryAfterSeconds)));
    return new ApiError(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.TOO_MANY_ATTEMPTS, detail, { 'Retry-After': seconds });
  }
}
