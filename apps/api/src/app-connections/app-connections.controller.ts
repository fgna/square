import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, SetMetadata } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, Matches, MaxLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { AllowInChildContext } from '../family/child-context';
import { AllowAppKey, ANY_PLUGIN, appConnectionOf } from './app-key';
import { AppConnectionsService } from './app-connections.service';

export class AppCodeDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{1,39}$/)
  pluginId: string;
}

export class ClaimAppCodeDto {
  @ApiProperty({ description: 'The code shown to the signed-in member; spaces and case do not matter' })
  @IsString()
  @MaxLength(32)
  code: string;
}

/** Native apps of plugins (docs/PLUGINS.md, "Native app"). */
@ApiTags('app-connections')
@Controller('app-connections')
export class AppConnectionsController {
  constructor(private connections: AppConnectionsService) {}

  @Get()
  @ApiOperation({ summary: 'Apps connected to my account and to my child profiles' })
  list(@CurrentUser('id') userId: string) {
    return this.connections.list(userId);
  }

  /** Allowed for a child: the key reaches only what this child already sees in the plugin, and the parent can withdraw it. */
  @Post('codes')
  @AllowInChildContext()
  @Throttle({ auth: { limit: 20, ttl: 900_000 } })
  @ApiOperation({ summary: 'Get a short code that connects the app of a plugin' })
  createCode(@CurrentUser() user: { id: string; profile?: { managed: boolean } }, @Body() dto: AppCodeDto) {
    return this.connections.createCode(user.id, user.profile?.managed === true, dto.pluginId);
  }

  /** Counted by address, because nobody is signed in yet. */
  @Post()
  @SetMetadata(IS_PUBLIC_KEY, true)
  @Throttle({ auth: { limit: 10, ttl: 900_000 } })
  @ApiOperation({ summary: 'The app swaps its code for a key' })
  claim(@Body() dto: ClaimAppCodeDto) {
    return this.connections.claim(dto.code);
  }

  @Delete('current')
  @AllowAppKey(ANY_PLUGIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The app disconnects itself' })
  disconnect(@Req() req: object) {
    return this.connections.disconnect(appConnectionOf(req)?.connectionId ?? '');
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Withdraw the access of an app' })
  withdraw(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.connections.withdraw(userId, id);
  }
}
