import { DynamicModule, Global, Module, NotFoundException } from '@nestjs/common';
import { RouterModule } from '@nestjs/core';
import type { PluginApiContext, PluginContentPack, PluginJournalEntries, PluginTaskAttempts, PluginLearningGroups, PluginClubs } from '@community/plugin-sdk/api';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { apiPlugins } from './registry.generated';
import { JournalEntryStore } from './data/journal-entries.store';
import { TaskAttemptStore } from './data/task-attempts.store';
import { ClubStore } from './data/clubs.store';
import { ContentPackService } from './data/content-pack.service';
import { LearningGroupsModule } from '../learning-groups/learning-groups.module';
import { LearningGroupsService } from '../learning-groups/learning-groups.service';
import { instanceCapabilities } from '../config/capabilities';
import { AllowInChildContext } from '../family/child-context';
import { AllowAppKey } from '../app-connections/app-key';

/** The Core services behind the SDK's data and contentPack, available app-wide. */
@Global()
@Module({
  providers: [JournalEntryStore, TaskAttemptStore, ContentPackService, ClubStore],
  exports: [JournalEntryStore, TaskAttemptStore, ContentPackService, ClubStore],
})
export class PluginDataModule {}

const SERVICES = Symbol('plugin services');

/** Forwards calls to a service that is only created when the app starts. */
function late<T extends object>(name: string, get: () => T | undefined): T {
  return new Proxy({} as T, {
    get: (_, method) => (...args: unknown[]) => {
      const service = get();
      if (!service) throw new Error(`Plugin service "${name}" is used before the app has started`);
      return (service as Record<string | symbol, (...a: unknown[]) => unknown>)[method](...args);
    },
  });
}

/**
 * Mounts the installed plugins (scripts/plugins.mjs) under /api/p/<plugin id>.
 * The global guards apply as for Core routes: sign-in is required unless a
 * route is public, Roles() restricts by role, and throttling counts as usual.
 */
@Module({})
export class PluginsModule {
  static register(plugins: { id: string; plugin: (typeof apiPlugins)[number]['plugin']; childProfiles?: true; apps?: true }[] = apiPlugins): DynamicModule {
    const services: { journal?: PluginJournalEntries; tasks?: PluginTaskAttempts; contentPack?: PluginContentPack; groups?: PluginLearningGroups; clubs?: ClubStore } = {};
    const data = { journal: late('data.journal', () => services.journal), tasks: late('data.tasks', () => services.tasks), groups: late('data.groups', () => services.groups) };
    const contentPack = late('contentPack', () => services.contentPack);
    const clubStore = late<ClubStore>('data.clubs', () => services.clubs);

    // Plugin calls bypass HTTP routing, so enforce the same Core capability gate
    // when forwarding to the group service. No unrestricted service access.
    const allowedGroups = () => {
      if (!instanceCapabilities.has('learning-groups')) throw new NotFoundException('Capability unavailable');
    };
    const guardedGroups: PluginLearningGroups = {
      list: (userId) => { allowedGroups(); return data.groups.list(userId); },
      pendingInvites: (userId) => { allowedGroups(); return data.groups.pendingInvites(userId); },
      create: (userId, details) => { allowedGroups(); return data.groups.create(userId, details); },
      invite: (groupId, targetId, userId) => { allowedGroups(); return data.groups.invite(groupId, targetId, userId); },
      accept: (inviteId, userId) => { allowedGroups(); return data.groups.accept(inviteId, userId); },
      decline: (inviteId, userId) => { allowedGroups(); return data.groups.decline(inviteId, userId); },
    };
    // Each plugin only sees its own clubs: the plugin id is bound here, never passed by the plugin.
    const clubsFor = (pluginId: string): PluginClubs => {
      const on = () => {
        if (!instanceCapabilities.has('clubs')) throw new NotFoundException('Capability unavailable');
        return clubStore;
      };
      return {
        mine: (userId) => on().mine(pluginId, userId),
        get: (userId, clubId) => on().get(pluginId, userId, clubId),
        create: (userId, details) => on().create(pluginId, userId, details),
        requestJoin: (userId, code, identity) => on().requestJoin(pluginId, userId, code, identity),
        withdraw: (userId, requestId) => on().withdraw(pluginId, userId, requestId),
        approve: (userId, clubId, requestId) => on().approve(pluginId, userId, clubId, requestId),
        decline: (userId, clubId, requestId) => on().decline(pluginId, userId, clubId, requestId),
        remove: (userId, clubId, memberId) => on().remove(pluginId, userId, clubId, memberId),
        leave: (userId, clubId) => on().leave(pluginId, userId, clubId),
        renewCode: (userId, clubId) => on().renewCode(pluginId, userId, clubId),
        record: (userId, clubId, input) => on().record(pluginId, userId, clubId, input),
        records: (userId, clubId, query) => on().records(pluginId, userId, clubId, query),
      };
    };
    const mounted = plugins.map(({ id, plugin, childProfiles, apps }) => {
      const ctx: PluginApiContext = { pluginId: id, Roles, CurrentUser, data: { ...data, groups: guardedGroups, clubs: clubsFor(id) }, contentPack };
      const { controllers = [], providers = [] } = plugin.register(ctx);
      // #113: only plugins that opt in are reachable with a child access token.
      if (childProfiles) for (const controller of controllers) AllowInChildContext()(controller);
      // A key of the plugin's native app reaches the routes of this plugin only.
      if (apps) for (const controller of controllers) AllowAppKey(id)(controller);
      // One module class per plugin, so the router can give each its prefix.
      const module = class {};
      Object.defineProperty(module, 'name', { value: `Plugin_${id.replace(/-/g, '_')}` });
      Module({ controllers, providers })(module);
      return { path: `p/${id}`, module };
    });
    return {
      module: PluginsModule,
      imports: [PluginDataModule, LearningGroupsModule, ...mounted.map((m) => m.module), RouterModule.register(mounted)],
      providers: [
        {
          // Created at start-up; binds the real services behind the context.
          provide: SERVICES,
          inject: [JournalEntryStore, TaskAttemptStore, ContentPackService, LearningGroupsService, ClubStore],
          useFactory: (journal: JournalEntryStore, tasks: TaskAttemptStore, pack: ContentPackService, groups: LearningGroupsService, clubs: ClubStore) => Object.assign(services, { journal, tasks, contentPack: pack, clubs, groups: { list: (userId: string) => groups.findAllForUser(userId), pendingInvites: (userId: string) => groups.myInvites(userId), create: (userId: string, details: { name: string; description?: string }) => groups.create(userId, details), invite: (groupId: string, invitedUserId: string, actorId: string) => groups.addMember(groupId, invitedUserId, actorId), accept: (inviteId: string, actorId: string) => groups.acceptInvite(inviteId, actorId), decline: (inviteId: string, actorId: string) => groups.removeInvite(inviteId, actorId) } }),
        },
      ],
    };
  }
}
