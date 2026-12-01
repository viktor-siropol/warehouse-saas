import type {
  INestApplicationContext,
} from '@nestjs/common';

import {
  NestFactory,
} from '@nestjs/core';

import {
  AppModule,
} from '../app.module.js';

let contextPromise:
  Promise<INestApplicationContext> |
  null = null;

export function getWorkerContext():
  Promise<INestApplicationContext> {
  if (
    !contextPromise
  ) {
    contextPromise =
      NestFactory.createApplicationContext(
        AppModule,
        {
          logger: [
            'log',
            'warn',
            'error',
          ],
        },
      );
  }

  return contextPromise;
}
