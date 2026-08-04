import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

/**
 * Middleware to parse x-user-id and x-user-name headers into req.user
 * This allows controllers to access user info via @Request() req.user
 */
@Injectable()
export class UserContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const userId = req.headers['x-user-id'] as string;
    const username = req.headers['x-user-name'] as string;

    // Create a user object from headers
    if (userId || username) {
      (req as any).user = {
        sub: userId,
        id: userId,
        preferred_username: username,
        username: username,
      };
    }

    next();
  }
}