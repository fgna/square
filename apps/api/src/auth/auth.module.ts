import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from './auth.service';
import { OAuthService } from './oauth.service';
import { PasswordRecoveryService } from './password-recovery.service';
import { RegistrationVerificationService } from './registration-verification.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtRefreshStrategy } from './strategies/jwt-refresh.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { ProfileContextGuard } from '../family/profile-context.guard';
import { AppKeyGuard } from '../app-connections/app-key.guard';
import { AppConnectionsModule } from '../app-connections/app-connections.module';
import { InvitesModule } from '../invites/invites.module';

@Module({
  imports: [
    PassportModule,
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'default-secret',
      signOptions: { expiresIn: '15m' },
    }),
    InvitesModule,
    AppConnectionsModule,
  ],
  providers: [
    AuthService,
    OAuthService,
    PasswordRecoveryService,
    RegistrationVerificationService,
    JwtStrategy,
    JwtRefreshStrategy,
    // Before the sign-in guard: apps of plugins sign in with their own key and reach only that plugin.
    {
      provide: APP_GUARD,
      useClass: AppKeyGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    // #113: after authentication, child access tokens reach only opted-in routes.
    {
      provide: APP_GUARD,
      useClass: ProfileContextGuard,
    },
  ],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
