import { forgetAccess, perRequestAlways, keepForRequest } from '../common/request-memo';
import { keptAccounts, type AccountRow } from './kept-accounts';
import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Global,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Put,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectModel,
  MongooseModule,
  Prop,
  Schema,
  SchemaFactory,
} from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import {
  IsBoolean,
  IsIn,
  ValidateIf,
  IsDefined,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  COHORTS,
  POLICY_COHORTS,
  DEFAULT_OFF_FEATURES,
  type AccessUser,
  type CohortPolicy,
  type FeatureAccess,
  type FeatureId,
  type UserCohort,
} from '@life-portal/shared-types';
import { pageAccess, resolveFeatureAccess } from '@life-portal/shared-domain';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { CurrentUser } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { AsPerson } from '../auth/acting';

const REQUIRED_MODULE = 'portal:module';
export const RequireModule = (id: FeatureId) => SetMetadata(REQUIRED_MODULE, id);
@Schema({ collection: 'feature_policies', timestamps: true })
class FeaturePolicy {
  @Prop({ type: String, required: true, unique: true, enum: COHORTS })
  cohort!: UserCohort;
  @Prop({ type: Object, default: {} }) overrides!: Partial<FeatureAccess>;
}
const FeaturePolicySchema = SchemaFactory.createForClass(FeaturePolicy);
/** Every switch in `FEATURE_IDS`, or saving it is refused ("property … should not exist"); a test checks. */
export class FeatureOverridesDto {
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() foodPosts?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() groups?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() epam?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() push?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() messages?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() postMedia?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() forYou?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() trainingLevels?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() forYouRanking?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() forYouMetrics?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() trainingRanks?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() tournaments?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() trainingPosts?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() pages?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() training?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() wishlist?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined) @IsBoolean() social?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  nutrition?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  money?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  stocks?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  loans?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  items?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  personal?: boolean;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  projects?: boolean;
}
class UpdateAccessDto {
  /** A group policy is only for `POLICY_COHORTS`; an account may also be put in `team`. */
  @IsIn(COHORTS) cohort!: UserCohort;
  /** Replaces overrides, so an empty object restores cohort defaults. */
  @IsDefined()
  @ValidateNested()
  @Type(() => FeatureOverridesDto)
  overrides!: FeatureOverridesDto;
}
const POLICIES_FOR_MS = 60_000;

@Injectable()
export class AccessService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @Inject(CONFIG) private readonly config: AppConfig,
    @InjectModel(FeaturePolicy.name)
    private readonly policies: Model<FeaturePolicy>,
  ) {}
  async forUser(userId: string) {
    // LP-325: guards and every widget of a screen ask this; one read per GET request.
    // LP-372: and per write, which asks for the same accounts again in its notifications.
    const found = await perRequestAlways(`access:${userId}`, () => this.readAccess(userId));
    return { ...found, access: { ...found.access } };
  }

  /**
   * LP-372: the groups' switches, one small row per group, kept for a minute and read again as
   * soon as one is saved here. What belongs to one account (its group, its own switches, a
   * suspension) is in `kept-accounts.ts`.
   */
  private async policyMap(): Promise<Map<string, Partial<FeatureAccess> | undefined>> {
    if (this.keptPolicies && Date.now() - this.keptPolicies.at < POLICIES_FOR_MS) return this.keptPolicies.rows;
    const asked = { at: Date.now(), rows: this.readPolicies() };
    this.keptPolicies = asked;
    asked.rows.catch(() => {
      if (this.keptPolicies === asked) this.keptPolicies = undefined;
    });
    return asked.rows;
  }

  private keptPolicies?: { at: number; rows: Promise<Map<string, Partial<FeatureAccess> | undefined>> };

  private async readPolicies() {
    const rows = await this.policies.find().lean();
    return new Map(rows.map((row) => [row.cohort as string, row.overrides as Partial<FeatureAccess> | undefined]));
  }

  private async readAccess(userId: string) {
    const [user, policies] = await Promise.all([this.accounts([userId]).then((rows) => rows.get(userId)), this.policyMap()]);
    if (!user) throw new UnauthorizedException('Account not found.');
    const cohort: UserCohort | 'developer' =
      userId === this.config.developerUserId
        ? 'developer'
        : (user.cohort ?? 'internal');
    // The developer has every feature, except default-off ones (#11), which follow the internal
    // group's policy: turning measurement on for internal accounts is what turns it on there.
    // Spec 049: the team group has the developer's features: no policy of its own, and the
    // default-off ones follow the internal group's switch.
    const likeDeveloper = cohort === 'developer' || cohort === 'team';
    const policy = policies.get(likeDeveloper ? 'internal' : cohort);
    const overrides =
      likeDeveloper
        ? Object.fromEntries(
            DEFAULT_OFF_FEATURES.map((id) => [id, policy?.[id]]),
          )
        : { ...policy, ...user.featureOverrides };
    // Spec 040: a page's features are fixed. The owner's switches are for people.
    const access = user.kind === 'page' ? pageAccess() : resolveFeatureAccess(cohort, overrides);
    // Spec 039: a suspended account has nothing switched on, so nothing of it is shown.
    // Spec 041: the same holds for a page its manager disabled.
    if (user.suspendedAt || user.disabledAt) for (const id of Object.keys(access) as FeatureId[]) access[id] = false;
    return { cohort, access, ...(user.kind === 'page' ? { page: true as const } : {}) };
  }
  /**
   * What several accounts have switched on, in two reads however many there are. The same
   * answer as `forUser()` for each; an account that does not exist is left out.
   */
  async forUsers(userIds: string[]): Promise<Map<string, FeatureAccess>> {
    return new Map([...(await this.readMany(userIds))].map(([id, found]) => [id, found.access]));
  }

  /** Reads these accounts at once, so `forUser()` for each in this request costs nothing (LP-376). */
  async prepare(userIds: string[]): Promise<void> {
    for (const [id, found] of await this.readMany(userIds)) keepForRequest(`access:${id}`, found);
  }

  /** LP-397: the accounts' own rows, from memory when they were read a moment ago and have not changed. */
  private async accounts(ids: string[]): Promise<Map<string, AccountRow>> {
    const found = new Map(ids.flatMap((id) => [[id, keptAccounts.get(id)] as const]).filter((pair): pair is [string, AccountRow] => !!pair[1]));
    const missing = ids.filter((id) => !found.has(id));
    if (!missing.length) return found;
    const asked = keptAccounts.generation();
    const fields = 'cohort featureOverrides suspendedAt disabledAt kind';
    const rows = missing.length === 1 ? [await this.users.findById(missing[0]).select(fields).lean()] : await this.users.find({ _id: { $in: missing } }).select(fields).lean();
    for (const [at, row] of rows.entries()) {
      if (!row) continue;
      const id = missing.length === 1 ? missing[at] : String(row._id);
      const account = row as unknown as AccountRow;
      found.set(id, account);
      keptAccounts.keep(id, account, asked);
    }
    return found;
  }

  private async readMany(userIds: string[]) {
    const ids = [...new Set(userIds)].filter((id) => isValidObjectId(id));
    if (!ids.length) return new Map();
    const [users, policyOf] = await Promise.all([this.accounts(ids), this.policyMap()]);
    const out = new Map<string, { cohort: UserCohort | 'developer'; access: FeatureAccess; page?: true }>();
    for (const [id, user] of users) {
      const cohort: UserCohort | 'developer' = id === this.config.developerUserId ? 'developer' : (user.cohort ?? 'internal');
      const likeDeveloper = cohort === 'developer' || cohort === 'team';
      const policy = policyOf.get(likeDeveloper ? 'internal' : cohort);
      const overrides =
        likeDeveloper
          ? Object.fromEntries(DEFAULT_OFF_FEATURES.map((feature) => [feature, policy?.[feature]]))
          : { ...policy, ...user.featureOverrides };
      const access = user.kind === 'page' ? pageAccess() : resolveFeatureAccess(cohort, overrides);
      if (user.suspendedAt || user.disabledAt) for (const feature of Object.keys(access) as FeatureId[]) access[feature] = false;
      out.set(id, { cohort, access, ...(user.kind === 'page' ? { page: true as const } : {}) });
    }
    return out;
  }
  async require(userId: string, module: FeatureId) {
    if (!(await this.forUser(userId)).access[module])
      throw new ForbiddenException(
        'This module is not available for your account.',
      );
  }
  /** Which of these accounts are suspended (spec 039). */
  async suspendedAmong(userIds: string[]): Promise<Set<string>> {
    const ids = userIds.filter((id) => isValidObjectId(id));
    if (!ids.length) return new Set();
    const rows = await this.users.find({ _id: { $in: ids }, suspendedAt: { $exists: true } }).select('_id').lean();
    return new Set(rows.map((row) => String(row._id)));
  }
  /** Where to write to an account's owner about the account itself (a removed post, a suspension). */
  async contactOf(userId: string): Promise<{ email: string; name: string } | undefined> {
    if (!isValidObjectId(userId)) return undefined;
    const user = await this.users.findById(userId).select('email name').lean();
    return user ? { email: user.email, name: user.name } : undefined;
  }
  /** The address the developer's account signs in with, for notices about the app itself. */
  async developerEmail(): Promise<string | undefined> {
    const id = this.config.developerUserId;
    if (!id || !isValidObjectId(id)) return undefined;
    return (await this.users.findById(id).select('email').lean())?.email;
  }
  /** Spec 049: the developer, or an account in the team group. */
  async isTeam(userId: string): Promise<boolean> {
    if (this.config.developerUserId && userId === this.config.developerUserId) return true;
    if (!isValidObjectId(userId)) return false;
    const user = await this.users.findById(userId).select('cohort kind suspendedAt').lean();
    return !!user && user.kind !== 'page' && !user.suspendedAt && user.cohort === 'team';
  }
  /** Spec 049: the team's screens (the board, the roadmap, the error log, sync health). */
  async requireTeam(userId: string) {
    if (!(await this.isTeam(userId))) throw new ForbiddenException('Team access required.');
  }
  /** The accounts in the team, the developer first, for assigning tasks. */
  async teamPeople(): Promise<{ id: string; name: string }[]> {
    const rows = await this.users
      .find({ $or: [{ cohort: 'team' }, ...(this.config.developerUserId && isValidObjectId(this.config.developerUserId) ? [{ _id: this.config.developerUserId }] : [])], kind: { $ne: 'page' } })
      .select('name')
      .lean();
    return rows
      .map((row) => ({ id: String(row._id), name: row.name }))
      .sort((a, b) => (a.id === this.config.developerUserId ? -1 : b.id === this.config.developerUserId ? 1 : a.name.localeCompare(b.name)));
  }
  requireDeveloper(userId: string) {
    if (!this.config.developerUserId || userId !== this.config.developerUserId)
      throw new ForbiddenException('Developer access required.');
  }
  async getPolicies(userId: string): Promise<CohortPolicy[]> {
    this.requireDeveloper(userId);
    const policies = await this.policies.find().lean();
    // Resolved, so the admin sees and owns a concrete value for every feature. A feature the
    // admin has never saved for a group shows (and behaves as) the code fallback until saved.
    return POLICY_COHORTS.map((cohort) => ({
      cohort,
      access: resolveFeatureAccess(
        cohort,
        policies.find((p) => p.cohort === cohort)?.overrides,
      ),
    }));
  }
  async updatePolicy(userId: string, dto: UpdateAccessDto) {
    this.requireDeveloper(userId);
    if (!(POLICY_COHORTS as readonly string[]).includes(dto.cohort)) throw new BadRequestException('The team group has no policy: it gets every feature.');
    await this.policies.findOneAndUpdate(
      { cohort: dto.cohort },
      { $set: { overrides: dto.overrides } },
      { upsert: true },
    );
    this.keptPolicies = undefined;
    return { success: true };
  }
  async listUsers(userId: string): Promise<AccessUser[]> {
    this.requireDeveloper(userId);
    const users = await this.users
      // Spec 040: a page's features are fixed, so it has no place in this list.
      .find({ kind: { $ne: 'page' } })
      .select('name cohort featureOverrides')
      .sort({ name: 1 })
      .limit(200)
      .lean();
    return users.map((user) => ({
      id: String(user._id),
      name: user.name,
      cohort:
        String(user._id) === this.config.developerUserId
          ? 'developer'
          : (user.cohort ?? 'internal'),
      overrides: user.featureOverrides ?? {},
    }));
  }
  async update(userId: string, targetId: string, dto: UpdateAccessDto) {
    this.requireDeveloper(userId);
    if (!isValidObjectId(targetId))
      throw new NotFoundException('Account not found.');
    if (targetId === this.config.developerUserId)
      throw new ForbiddenException(
        'Developer access is configured on the server.',
      );
    const found = await this.users.findByIdAndUpdate(targetId, {
      $set: { cohort: dto.cohort, featureOverrides: dto.overrides },
    });
    if (!found) throw new NotFoundException('Account not found.');
    forgetAccess(targetId);
    return { success: true };
  }
}
@Injectable()
export class ModuleAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const module = this.reflector.getAllAndOverride<FeatureId>(REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!module) return true;
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { userId: string } }>();
    // Alternate credentials are checked at their verified-owner boundary instead.
    if (!request.user) return true;
    await this.access.require(request.user.userId, module);
    return true;
  }
}
@AsPerson()
@Controller('access/users')
class AccessController {
  constructor(private readonly access: AccessService) {}
  @Get('policies') policies(@CurrentUser('userId') userId: string) {
    return this.access.getPolicies(userId);
  }
  @Put('policies') policy(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdateAccessDto,
  ) {
    return this.access.updatePolicy(userId, dto);
  }
  @Get() list(@CurrentUser('userId') userId: string) {
    return this.access.listUsers(userId);
  }
  @Put(':id') update(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAccessDto,
  ) {
    return this.access.update(userId, id, dto);
  }
}
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: FeaturePolicy.name, schema: FeaturePolicySchema },
    ]),
  ],
  providers: [AccessService],
  exports: [AccessService],
  controllers: [AccessController],
})
export class AccessModule {}
