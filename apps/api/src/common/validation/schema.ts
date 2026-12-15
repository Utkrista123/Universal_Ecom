import { z } from 'zod';

export function strictObject<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.strictObject(shape);
}

export function trimmedString(maxLength = 255) {
  return z.string().trim().min(1).max(maxLength);
}
