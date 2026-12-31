import { Global, Module } from '@nestjs/common';
import { ProtectionModule } from './protection.module.js';
import { ProtectionRuntime } from './protection-runtime.js';
import { ContactStorage } from './contact-storage.js';

@Global()
@Module({
  imports: [ProtectionModule],
  providers: [{
    provide: ContactStorage,
    inject: [ProtectionRuntime],
    useFactory: (runtime: ProtectionRuntime) => new ContactStorage(runtime, process.env['WH_CONTACT_STORAGE']),
  }],
  exports: [ContactStorage],
})
export class ContactStorageModule {}
