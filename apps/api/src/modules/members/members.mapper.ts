import { Injectable } from '@nestjs/common'
import {
  MEMBERSHIP_FEE_STATES,
  type FeeSummary,
  type MemberDetail,
  type MemberListItem,
  type MembersList,
  type MemberSelf,
  type MembershipFeeState,
  type MembershipYear,
} from './contracts/member.contract'
import type { z } from 'zod'
import type { memberPaymentSchema } from './contracts/member.contract'
import { MembershipFee } from './entities/membership-fee.entity'
import { MembershipPayment } from './entities/membership-payment.entity'
import { Member } from './entities/member.entity'
import type { MembersListResult } from './members.service'
import { parseRoles } from './members.util'

@Injectable()
export class MembersMapper {
  /** Derives the fee state from the expected amount and the sum of recorded payments. */
  static deriveFeeState(expectedAmountCents: number, paidAmountCents: number): MembershipFeeState {
    if (paidAmountCents <= 0) return MEMBERSHIP_FEE_STATES[0] // unpaid
    if (paidAmountCents < expectedAmountCents) return MEMBERSHIP_FEE_STATES[1] // partly_paid
    return MEMBERSHIP_FEE_STATES[2] // paid
  }

  private paidAmountCents(fee: MembershipFee | undefined): number {
    if (!fee || !fee.payments.isInitialized()) return 0
    return fee.payments.getItems().reduce((sum, payment) => sum + payment.amountCents, 0)
  }

  /** The membership of `year`; a member with none for that year reads unpaid, nothing expected. */
  toFeeSummary(fee: MembershipFee | undefined, year: number): FeeSummary {
    const expectedAmountCents = fee?.expectedAmountCents ?? 0
    const paidAmountCents = this.paidAmountCents(fee)

    return {
      year,
      category: fee?.category ?? null,
      isRecorded: fee !== undefined,
      expectedAmountCents,
      paidAmountCents,
      state: MembersMapper.deriveFeeState(expectedAmountCents, paidAmountCents),
    }
  }

  /** The summary of a membership that exists: its own year. */
  toRecordedFeeSummary(fee: MembershipFee): FeeSummary {
    return this.toFeeSummary(fee, fee.year)
  }

  toMembershipYear(fee: MembershipFee): MembershipYear {
    const expectedAmountCents = fee.expectedAmountCents
    const paidAmountCents = this.paidAmountCents(fee)
    return {
      year: fee.year,
      category: fee.category ?? null,
      expectedAmountCents,
      paidAmountCents,
      state: MembersMapper.deriveFeeState(expectedAmountCents, paidAmountCents),
      payments: fee.payments.isInitialized() ? this.toFeePayments(fee.payments.getItems()) : [],
    }
  }

  toMemberSelf(member: Member, fee: MembershipFee | undefined, year: number): MemberSelf {
    const user = member.user
    return {
      id: member.id,
      membershipNumber: member.membershipNumber,
      name: user.name,
      identifiers: {
        email: this.realEmail(user.email),
        emailVerified: user.emailVerified,
        phoneNumber: user.phoneNumber ?? null,
        phoneNumberVerified: user.phoneNumberVerified ?? false,
      },
      status: member.status,
      roles: parseRoles(user.role),
      profile: {
        addressLine1: member.addressLine1 ?? null,
        addressLine2: member.addressLine2 ?? null,
        postalCode: member.postalCode ?? null,
        city: member.city ?? null,
        phone: member.phone ?? null,
      },
      fee: this.toFeeSummary(fee, year),
      joinedAt: member.joinedAt ?? null,
      version: member.version,
    }
  }

  /** `memberships` holds every year the member has, any order; `year` is the current one. */
  toMemberDetail(member: Member, memberships: MembershipFee[], year: number): MemberDetail {
    const changes = member.statusChanges.isInitialized() ? member.statusChanges.getItems() : []
    const current = memberships.find((fee) => fee.year === year)
    const years = [...memberships].sort((a, b) => b.year - a.year)

    return {
      ...this.toMemberSelf(member, current, year),
      statusHistory: [...changes]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((change) => ({
          fromStatus: change.fromStatus ?? null,
          toStatus: change.toStatus,
          reason: change.reason ?? null,
          changedByName: change.changedByUser?.name ?? null,
          createdAt: change.createdAt,
        })),
      payments: current ? this.toMembershipYear(current).payments : [],
      memberships: years.map((fee) => this.toMembershipYear(fee)),
    }
  }

  toMemberListItem(member: Member, feeState: MembershipFeeState): MemberListItem {
    const user = member.user
    return {
      id: member.id,
      membershipNumber: member.membershipNumber,
      name: user.name,
      email: this.realEmail(user.email),
      phoneNumber: user.phoneNumber ?? null,
      status: member.status,
      roles: parseRoles(user.role),
      feeState,
      createdAt: member.createdAt,
    }
  }

  toMembersList(
    { members, total, pagination }: MembersListResult,
    feeStateByMemberId: Map<string, MembershipFeeState>,
  ): MembersList {
    return {
      data: members.map((member) =>
        this.toMemberListItem(
          member,
          feeStateByMemberId.get(member.id) ?? MEMBERSHIP_FEE_STATES[0],
        ),
      ),
      meta: {
        itemCount: total,
        pageSize: pagination.pageSize,
        offset: pagination.offset,
        hasMore: pagination.offset + pagination.pageSize < total,
      },
    }
  }

  toFeePayment(payment: MembershipPayment): z.infer<typeof memberPaymentSchema> {
    return {
      id: payment.id,
      kind: payment.kind,
      amountCents: payment.amountCents,
      method: payment.method,
      paidAt: payment.paidAt,
      note: payment.note ?? null,
      recordedByName: payment.recordedByUser?.name ?? '',
      createdAt: payment.createdAt,
    }
  }

  toFeePayments(payments: MembershipPayment[]): z.infer<typeof memberPaymentSchema>[] {
    return payments.map((payment) => this.toFeePayment(payment))
  }

  private realEmail(email: string | null | undefined): string | null {
    if (!email || email.endsWith('@phone.grocery.local')) return null
    return email
  }
}
