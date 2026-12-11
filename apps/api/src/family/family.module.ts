import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { FamilyController, FamilyStartController } from './family.controller';
import { FamilyService } from './family.service';

/** Managed child profiles (#113). Its routes answer 404 unless managed-profiles is enabled. */
@Module({
  imports: [
    AuthModule,
    // Same secret and fallback as AuthModule: child tokens are checked by JwtStrategy.
    JwtModule.register({ secret: process.env.JWT_SECRET || 'default-secret' }),
  ],
  controllers: [FamilyStartController, FamilyController],
  providers: [FamilyService],
})
export class FamilyModule {}
