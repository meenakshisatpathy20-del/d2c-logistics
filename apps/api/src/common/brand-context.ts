import { AsyncLocalStorage } from 'node:async_hooks';
import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';

/**
 * Which brand this request (or job run) acts for. Set from the signed-in
 * person, so each brand on the platform sees and changes only its own data.
 */
export const brandContext = new AsyncLocalStorage<{ brandId: string }>();

/** Runs every signed-in request inside its brand. */
@Injectable()
export class BrandContextInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const brandId = ctx.switchToHttp().getRequest<{ user?: { brandId?: string }; brandId?: string }>()?.user?.brandId;
    if (!brandId) return next.handle();
    return new Observable((sub) => brandContext.run({ brandId }, () => next.handle().subscribe(sub)));
  }
}
