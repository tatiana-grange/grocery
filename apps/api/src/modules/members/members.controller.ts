import {
  FilteringParams,
  PaginationParams,
  SortingParams,
  TypedBody,
  TypedController,
  TypedParam,
  TypedQuery,
  TypedRoute,
} from '@lonestone/nzoth/server'
import { HttpCode, UseGuards } from '@nestjs/common'
import { LoggedInBetterAuthSession } from '../auth/auth.config'
import { AdminOnly, MemberScoped, Session } from '../auth/auth.decorator'
import { AuthGuard } from '../auth/auth.guard'
import {
  type CreateMemberInput,
  createMemberSchema,
  feePaymentsListSchema,
  feeSummarySchema,
  type MemberDetail,
  type MemberFiltering,
  memberDetailSchema,
  memberFilteringSchema,
  type MemberPagination,
  memberPaginationSchema,
  memberSelfSchema,
  membershipFeeAmountsSchema,
  type MembershipFeeAmounts,
  membershipYearNumberQuerySchema,
  type MemberSorting,
  memberSortingSchema,
  type MemberValidationInput,
  memberValidationSchema,
  membersListSchema,
  type MembershipIntakeInput,
  membershipIntakeSchema,
  type ReactivateMemberInput,
  reactivateMemberSchema,
  type RecordFeePaymentInput,
  recordFeePaymentSchema,
  type SelfTerminateInput,
  selfTerminateSchema,
  type SetFeeInput,
  setFeeSchema,
  type SetMemberRolesInput,
  setMemberRolesSchema,
  type TerminateMemberInput,
  terminateMemberSchema,
  type UpdateProfileInput,
  updateProfileSchema,
} from './contracts/member.contract'
import { MembersMapper } from './members.mapper'
import { MembersService } from './members.service'
import { MembershipMapper } from './membership.mapper'
import { MembershipYearService } from './membership-year.service'
import type { Member } from './entities/member.entity'
import { idParamSchema } from '../../common/route-param'

@TypedController('admin/members', undefined, { tags: ['Admin Members'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminMembersController {
  constructor(
    private readonly membersService: MembersService,
    private readonly membersMapper: MembersMapper,
    private readonly membershipYear: MembershipYearService,
  ) {}

  private async toDetail(member: Member): Promise<MemberDetail> {
    return this.membersMapper.toMemberDetail(
      member,
      await this.membersService.listMemberships(member.id),
      this.membershipYear.currentYear(),
    )
  }

  @TypedRoute.Get('', membersListSchema)
  async list(
    @PaginationParams(memberPaginationSchema) pagination: MemberPagination,
    @SortingParams(memberSortingSchema) sort?: MemberSorting,
    @FilteringParams(memberFilteringSchema) filter?: MemberFiltering,
  ) {
    const result = await this.membersService.listMembers(pagination, sort, filter)
    const feeStates = await this.membersService.feeStatesFor(result.members.map((m) => m.id))
    return this.membersMapper.toMembersList(result, feeStates)
  }

  @TypedRoute.Get(':id', memberDetailSchema)
  async detail(@TypedParam('id', idParamSchema) id: string): Promise<MemberDetail> {
    const member = await this.membersService.getMemberDetail(id)
    return this.toDetail(member)
  }

  @TypedRoute.Post('', memberDetailSchema)
  async create(
    @Session() session: LoggedInBetterAuthSession,
    @TypedBody(createMemberSchema) body: CreateMemberInput,
  ): Promise<MemberDetail> {
    const created = await this.membersService.createMember(body, session.user.id)
    return this.toDetail(await this.membersService.getMemberDetail(created.id))
  }

  @TypedRoute.Post(':id/validation', memberDetailSchema)
  @HttpCode(200)
  async decide(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(memberValidationSchema) body: MemberValidationInput,
  ): Promise<MemberDetail> {
    const member =
      body.decision === 'validate'
        ? await this.membersService.validateMember(id, body.version, session.user.id)
        : await this.membersService.rejectMember(id, body.version, body.reason, session.user.id)
    return this.toDetail(member)
  }

  @TypedRoute.Put(':id/profile', memberDetailSchema)
  async updateProfile(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateProfileSchema) body: UpdateProfileInput,
  ): Promise<MemberDetail> {
    await this.membersService.updateMemberProfile(id, body)
    return this.toDetail(await this.membersService.getMemberDetail(id))
  }

  @TypedRoute.Put(':id/fee', feeSummarySchema)
  async setFee(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(setFeeSchema) body: SetFeeInput,
  ) {
    const fee = await this.membersService.setExpectedFee(id, body)
    return this.membersMapper.toRecordedFeeSummary(fee)
  }

  @TypedRoute.Get(':id/fee/payments', feePaymentsListSchema)
  async listFeePayments(
    @TypedParam('id', idParamSchema) id: string,
    @TypedQuery('year', membershipYearNumberQuerySchema) year?: number,
  ) {
    return this.membersMapper.toFeePayments(await this.membersService.listFeePayments(id, year))
  }

  @TypedRoute.Post(':id/fee/payments', feeSummarySchema)
  @HttpCode(200)
  async recordFeePayment(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(recordFeePaymentSchema) body: RecordFeePaymentInput,
  ) {
    const fee = await this.membersService.recordFeePayment(id, body, session.user.id)
    return this.membersMapper.toRecordedFeeSummary(fee)
  }

  @TypedRoute.Put(':id/roles', memberDetailSchema)
  async setRoles(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(setMemberRolesSchema) body: SetMemberRolesInput,
  ): Promise<MemberDetail> {
    await this.membersService.setRoles(id, body.roles, body.version)
    return this.toDetail(await this.membersService.getMemberDetail(id))
  }

  @TypedRoute.Post(':id/termination', memberDetailSchema)
  @HttpCode(200)
  async terminate(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(terminateMemberSchema) body: TerminateMemberInput,
  ): Promise<MemberDetail> {
    const member = await this.membersService.adminTerminate(id, body.reason, session.user.id)
    return this.toDetail(member)
  }

  @TypedRoute.Post(':id/reactivation', memberDetailSchema)
  @HttpCode(200)
  async reactivate(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(reactivateMemberSchema) body: ReactivateMemberInput,
  ): Promise<MemberDetail> {
    const member = await this.membersService.reactivate(id, body.version, session.user.id)
    return this.toDetail(member)
  }
}

@TypedController('members/me', undefined, { tags: ['Member self-service'] })
@UseGuards(AuthGuard)
@MemberScoped()
export class MemberSelfController {
  constructor(
    private readonly membersService: MembersService,
    private readonly membersMapper: MembersMapper,
    private readonly membershipYear: MembershipYearService,
  ) {}

  @TypedRoute.Get('', memberSelfSchema)
  async me(@Session() session: LoggedInBetterAuthSession) {
    const { member, fee } = await this.membersService.getMyAccount(session.user.id)
    return this.membersMapper.toMemberSelf(member, fee, this.membershipYear.currentYear())
  }

  @TypedRoute.Put('profile', memberSelfSchema)
  async updateProfile(
    @Session() session: LoggedInBetterAuthSession,
    @TypedBody(updateProfileSchema) body: UpdateProfileInput,
  ) {
    await this.membersService.updateMyProfile(session.user.id, body)
    const { member, fee } = await this.membersService.getMyAccount(session.user.id)
    return this.membersMapper.toMemberSelf(member, fee, this.membershipYear.currentYear())
  }

  @TypedRoute.Post('termination', memberSelfSchema)
  @HttpCode(200)
  async terminate(
    @Session() session: LoggedInBetterAuthSession,
    @TypedBody(selfTerminateSchema) _body: SelfTerminateInput,
  ) {
    const member = await this.membersService.selfTerminate(session.user.id)
    const fee = await this.membersService.getFeeForMember(member.id)
    return this.membersMapper.toMemberSelf(member, fee, this.membershipYear.currentYear())
  }
}

@TypedController('admin/membership-intake', undefined, { tags: ['Admin Members'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class MembershipIntakeController {
  constructor(private readonly membersService: MembersService) {}

  @TypedRoute.Get('', membershipIntakeSchema)
  async get(): Promise<MembershipIntakeInput> {
    const setting = await this.membersService.getIntakeSetting()
    return { open: setting.open }
  }

  @TypedRoute.Put('', membershipIntakeSchema)
  async set(
    @TypedBody(membershipIntakeSchema) body: MembershipIntakeInput,
  ): Promise<MembershipIntakeInput> {
    const setting = await this.membersService.setIntakeOpen(body.open)
    return { open: setting.open }
  }
}

@TypedController('admin/membership-fee-settings', undefined, { tags: ['Admin Members'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class MembershipFeeSettingsController {
  constructor(private readonly membershipYear: MembershipYearService) {}

  @TypedRoute.Get('', membershipFeeAmountsSchema)
  async get(): Promise<MembershipFeeAmounts> {
    return MembershipMapper.toFeeAmounts(await this.membershipYear.readAmounts())
  }

  @TypedRoute.Put('', membershipFeeAmountsSchema)
  async set(
    @TypedBody(membershipFeeAmountsSchema) body: MembershipFeeAmounts,
  ): Promise<MembershipFeeAmounts> {
    return MembershipMapper.toFeeAmounts(
      await this.membershipYear.updateAmounts(MembershipMapper.toAmounts(body)),
    )
  }
}
