import { Module } from '@nestjs/common';
import { ProtectionRuntime } from './protection-runtime.js';

@Module({
  providers: [{ provide: ProtectionRuntime, useFactory: () => new ProtectionRuntime(process.env) }],
  exports: [ProtectionRuntime],
})
export class ProtectionModule {}
