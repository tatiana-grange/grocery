import { registerSchema } from '@lonestone/nzoth/server'
import { BadRequestException, createParamDecorator, HttpStatus } from '@nestjs/common'
import type { ExecutionContext } from '@nestjs/common'
import { ApiBody } from '@nestjs/swagger'
import { z } from 'zod'

function isApplicationJson(contentType: string | undefined): boolean {
  return (
    contentType !== undefined &&
    contentType
      .split(';')
      .map((part) => part.trim())
      .includes('application/json')
  )
}

/**
 * Like `TypedBody`, for a route a client may call with no body at all. `TypedBody` answers 400
 * when the request has no `Content-Type: application/json`. This one reads a missing body as
 * `undefined` and lets the schema decide (give it a `.default({})`). A body that is sent must
 * still be JSON and must still pass the schema. The OpenAPI body is marked not required.
 */
export function OptionalTypedBody(schema: z.ZodType): ParameterDecorator {
  const apiBody = ApiBody({ required: false, schema: registerSchema(schema, 'Body') })
  const paramDecorator = createParamDecorator((_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<{
      body?: Record<string, unknown>
      headers: Record<string, string | undefined>
    }>()
    const hasBody = request.body !== undefined && Object.keys(request.body).length > 0
    if (hasBody && !isApplicationJson(request.headers['content-type'])) {
      throw new BadRequestException('Content-Type must be application/json')
    }
    try {
      return schema.parse(hasBody ? request.body : undefined)
    } catch (error) {
      if (error instanceof z.ZodError) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          message: 'Validation failed',
          errors: error.issues,
        })
      }
      throw error
    }
  })

  return (target, propertyKey, parameterIndex) => {
    if (propertyKey === undefined) return
    apiBody(target.constructor, propertyKey, {
      value: (target as Record<string | symbol, unknown>)[propertyKey],
      writable: true,
      enumerable: true,
      configurable: true,
    })
    paramDecorator()(target, propertyKey, parameterIndex)
  }
}
