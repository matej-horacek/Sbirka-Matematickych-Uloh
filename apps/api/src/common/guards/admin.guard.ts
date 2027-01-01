import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_ADMIN_ONLY } from '../decorators/admin-only.decorator.js';
import type { CurrentUserData } from '../decorators/current-user.decorator.js';
import { ApiError } from '../errors/api-error.js';

/** Global guard for routes marked @AdminOnly(). Runs after JwtAuthGuard, which loads the user on every request. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.reflector.getAllAndOverride<boolean>(IS_ADMIN_ONLY, [context.getHandler(), context.getClass()])) {
      return true;
    }
    const { user } = context.switchToHttp().getRequest<Request & { user?: CurrentUserData }>();
    if (user?.role !== 'ADMIN') throw ApiError.forbidden();
    return true;
  }
}
