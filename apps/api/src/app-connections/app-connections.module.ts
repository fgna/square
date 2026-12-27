import { Module } from '@nestjs/common';
import { AppConnectionsController } from './app-connections.controller';
import { APP_PLUGINS, AppConnectionsService, installedAppPlugins } from './app-connections.service';

@Module({
  controllers: [AppConnectionsController],
  providers: [AppConnectionsService, { provide: APP_PLUGINS, useValue: installedAppPlugins }],
  exports: [AppConnectionsService],
})
export class AppConnectionsModule {}
