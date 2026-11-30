import {
  createFilterQueryStringSchema,
  createPaginationQuerySchema,
  createSortingQueryStringSchema,
  paginatedSchema,
} from '@lonestone/nzoth/server'
import { z } from 'zod'

// -------------------------------------------------------------------------------------------------
// Enums (kept in the contract, exposed via .meta() so the frontends can render pickers)
// -------------------------------------------------------------------------------------------------

export const MEMBER_STATUSES = ['pending', 'active', 'rejected', 'terminated'] as const
export const memberStatusSchema = z.enum(MEMBER_STATUSES).meta({
  title: 'MemberStatus',
  description: 'Lifecycle status of a cooperative member',
})
export type MemberStatus = z.infer<typeof memberStatusSchema>

export const MEMBERSHIP_FEE_STATES = ['unpaid', 'partly_paid', 'paid'] as const
export const membershipFeeStateSchema = z.enum(MEMBERSHIP_FEE_STATES).meta({
  title: 'MembershipFeeState',
  description: 'Derived from the sum of recorded payments against the expected amount',
})
export type MembershipFeeState = z.infer<typeof membershipFeeStateSchema>

export const MEMBERSHIP_PAYMENT_KINDS = ['payment', 'adjustment'] as const
export const membershipPaymentKindSchema = z.enum(MEMBERSHIP_PAYMENT_KINDS).meta({
  title: 'MembershipPaymentKind',
  description: 'A correction is recorded as an "adjustment" row, never by editing a payment',
})
export type MembershipPaymentKind = z.infer<typeof membershipPaymentKindSchema>

export const MEMBERSHIP_CATEGORIES = ['household', 'single'] as const
export const membershipCategorySchema = z.enum(MEMBERSHIP_CATEGORIES).meta({
  title: 'MembershipCategory',
  description: 'A membership is for a whole household or for a single person',
  examples: ['household'],
})
export type MembershipCategory = z.infer<typeof membershipCategorySchema>

/** What an admin can type in by hand. `wallet` is only ever written by a purchase. */
export const MANUAL_MEMBERSHIP_PAYMENT_METHODS = ['cash', 'transfer', 'other'] as const
export const manualMembershipPaymentMethodSchema = z.enum(MANUAL_MEMBERSHIP_PAYMENT_METHODS).meta({
  title: 'ManualMembershipPaymentMethod',
  description: 'How a membership fee reached the cooperative by hand',
})
export type ManualMembershipPaymentMethod = z.infer<typeof manualMembershipPaymentMethodSchema>

export const MEMBERSHIP_PAYMENT_METHODS = [...MANUAL_MEMBERSHIP_PAYMENT_METHODS, 'wallet'] as const
export const membershipPaymentMethodSchema = z.enum(MEMBERSHIP_PAYMENT_METHODS).meta({
  title: 'MembershipPaymentMethod',
  description:
    'How a membership-fee payment was made. "wallet" is a fee taken from the member’s wallet ' +
    'by a purchase.',
})
export type MembershipPaymentMethod = z.infer<typeof membershipPaymentMethodSchema>

export const MEMBERSHIP_REFUSAL_CODES = ['membership_category_required'] as const
export const membershipRefusalSchema = z.enum(MEMBERSHIP_REFUSAL_CODES).meta({
  title: 'MembershipRefusal',
  description:
    'Why a purchase was refused for a membership reason. Carried in the 409 body beside ' +
    'statusCode, so the client can branch on it.',
})
export type MembershipRefusal = z.infer<typeof membershipRefusalSchema>

export const USER_ROLES = ['member', 'distributor', 'admin'] as const
export const userRoleSchema = z.enum(USER_ROLES).meta({
  title: 'UserRole',
  description:
    'Access role. "admin" is a superset of "member". "distributor" opens the distribution ' +
    'table and nothing else; an admin reaches it without holding the role.',
})
export type UserRole = z.infer<typeof userRoleSchema>

// -------------------------------------------------------------------------------------------------
// Shared response schemas
// -------------------------------------------------------------------------------------------------

export const memberProfileSchema = z
  .object({
    addressLine1: z.string().nullish(),
    addressLine2: z.string().nullish(),
    postalCode: z.string().nullish(),
    city: z.string().nullish(),
    phone: z.string().nullish(),
  })
  .meta({ title: 'MemberProfile', description: 'A member’s editable personal details' })

export type MemberProfile = z.infer<typeof memberProfileSchema>

export const memberIdentifiersSchema = z
  .object({
    email: z.string().email().nullish(),
    emailVerified: z.boolean(),
    phoneNumber: z.string().nullish(),
    phoneNumberVerified: z.boolean(),
  })
  .meta({
    title: 'MemberIdentifiers',
    description: 'The email and/or phone the account signs in with',
  })

export type MemberIdentifiers = z.infer<typeof memberIdentifiersSchema>

export const feeSummarySchema = z
  .object({
    year: z.number().int(),
    category: membershipCategorySchema.nullish(),
    /** False when the member has no membership for the year: nothing is expected or paid yet. */
    isRecorded: z.boolean(),
    expectedAmountCents: z.number().int().nonnegative(),
    paidAmountCents: z.number().int(),
    state: membershipFeeStateSchema,
  })
  .meta({
    title: 'FeeSummary',
    description:
      'The membership of one calendar year (the current one unless a route says otherwise): ' +
      'its category, the expected amount, the total paid, and the derived state',
  })

export type FeeSummary = z.infer<typeof feeSummarySchema>

export const memberSelfSchema = z
  .object({
    id: z.string().uuid(),
    membershipNumber: z.string(),
    name: z.string(),
    identifiers: memberIdentifiersSchema,
    status: memberStatusSchema,
    roles: z.array(userRoleSchema),
    profile: memberProfileSchema,
    fee: feeSummarySchema,
    joinedAt: z.date().nullish(),
    version: z.number().int(),
  })
  .meta({ title: 'MemberSelf', description: 'The signed-in member’s own account' })

export type MemberSelf = z.infer<typeof memberSelfSchema>

export const memberStatusChangeSchema = z
  .object({
    fromStatus: memberStatusSchema.nullish(),
    toStatus: memberStatusSchema,
    reason: z.string().nullish(),
    changedByName: z.string().nullish(),
    createdAt: z.date(),
  })
  .meta({ title: 'MemberStatusChange', description: 'One entry in a member’s status history' })

export const memberPaymentSchema = z
  .object({
    id: z.string().uuid(),
    kind: membershipPaymentKindSchema,
    amountCents: z.number().int(),
    method: membershipPaymentMethodSchema,
    paidAt: z.date(),
    note: z.string().nullish(),
    recordedByName: z.string(),
    createdAt: z.date(),
  })
  .meta({
    title: 'MemberPayment',
    description: 'One recorded membership-fee payment or adjustment',
  })

export const membershipYearSchema = z
  .object({
    year: z.number().int(),
    category: membershipCategorySchema.nullish(),
    expectedAmountCents: z.number().int().nonnegative(),
    paidAmountCents: z.number().int(),
    state: membershipFeeStateSchema,
    payments: z.array(memberPaymentSchema),
  })
  .meta({
    title: 'MembershipYear',
    description: 'The membership of one calendar year, with the payments recorded against it',
  })

export type MembershipYear = z.infer<typeof membershipYearSchema>

export const memberDetailSchema = memberSelfSchema
  .extend({
    statusHistory: z.array(memberStatusChangeSchema),
    /** The current year's payments. */
    payments: z.array(memberPaymentSchema),
    /** Every year the member has a membership for, newest first. */
    memberships: z.array(membershipYearSchema),
  })
  .meta({ title: 'MemberDetail', description: 'Full back-office view of a member' })

export type MemberDetail = z.infer<typeof memberDetailSchema>

export const memberListItemSchema = z
  .object({
    id: z.string().uuid(),
    membershipNumber: z.string(),
    name: z.string(),
    email: z.string().email().nullish(),
    phoneNumber: z.string().nullish(),
    status: memberStatusSchema,
    roles: z.array(userRoleSchema),
    feeState: membershipFeeStateSchema,
    createdAt: z.date(),
  })
  .meta({ title: 'MemberListItem', description: 'A member as shown in the back-office list' })

export type MemberListItem = z.infer<typeof memberListItemSchema>

export const membersListSchema = paginatedSchema(memberListItemSchema).meta({
  title: 'MembersList',
  description: 'A paginated list of members',
})

export type MembersList = z.infer<typeof membersListSchema>

// -------------------------------------------------------------------------------------------------
// Back-office actions
// -------------------------------------------------------------------------------------------------

export const memberValidationSchema = z
  .discriminatedUnion('decision', [
    z.object({ decision: z.literal('validate'), version: z.number().int() }),
    z.object({
      decision: z.literal('reject'),
      reason: z.string().min(1),
      version: z.number().int(),
    }),
  ])
  .meta({
    title: 'MemberValidation',
    description: 'Validate a pending member (moves them to active) or reject them with a reason',
    examples: [{ decision: 'validate', version: 0 }],
  })

export type MemberValidationInput = z.infer<typeof memberValidationSchema>

export const createMemberSchema = z
  .object({
    name: z.string().min(2),
    email: z.string().email().nullish(),
    phoneNumber: z.string().nullish(),
    profile: memberProfileSchema.partial().optional(),
    roles: z.array(userRoleSchema).min(1).default(['member']),
    status: z.enum(['pending', 'active']).default('active'),
  })
  .refine((data) => Boolean(data.email || data.phoneNumber), {
    message: 'provide an email address or a phone number',
  })
  .meta({
    title: 'CreateMember',
    description:
      'An administrator creates a member directly. The person receives no password — they use "forgot password" to set one.',
    examples: [{ name: 'Zoé Martin', email: 'zoe@example.com', status: 'active' }],
  })

export type CreateMemberInput = z.infer<typeof createMemberSchema>

export const membershipIntakeSchema = z.object({ open: z.boolean() }).meta({
  title: 'MembershipIntake',
  description: 'Whether self-registration is currently accepted',
  examples: [{ open: true }],
})

export type MembershipIntakeInput = z.infer<typeof membershipIntakeSchema>

// -------------------------------------------------------------------------------------------------
// Self-service and fee management
// -------------------------------------------------------------------------------------------------

export const updateProfileSchema = memberProfileSchema
  .partial()
  .extend({
    name: z.string().min(2).optional(),
    version: z.number().int(),
  })
  .meta({
    title: 'UpdateMemberProfile',
    description: 'Update a member’s name and personal details (send the version you loaded)',
    examples: [{ name: 'Zoé Martin', city: 'Nantes', phone: '+33612345678', version: 1 }],
  })

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>

/**
 * A membership year an admin can name: an integer from 2020. The service refuses a year more
 * than one past the current Paris year, with its own clock.
 */
export const membershipYearNumberSchema = z
  .number()
  .int()
  .min(2020)
  .meta({
    title: 'MembershipYearNumber',
    description:
      'A calendar year, from 2020. A year more than one past the current Paris year is ' +
      'refused with 400.',
    examples: [2026],
  })

/** The same year, read from a query string. */
export const membershipYearNumberQuerySchema = z.coerce
  .number()
  .pipe(membershipYearNumberSchema)
  .optional()
  .meta({
    title: 'MembershipYearQuery',
    description: 'The membership year to read; the current Paris year when absent',
  })

export const setFeeSchema = z
  .object({
    expectedAmountCents: z.number().int().nonnegative(),
    version: z.number().int(),
    year: membershipYearNumberSchema.optional(),
  })
  .meta({
    title: 'SetMembershipFee',
    description:
      'Set the expected membership fee of a year (the current year unless `year` is sent) for a ' +
      'member (the "variable fee"). Send the member version you loaded — a stale value ' +
      'returns 409. Answers 404 when the member has no membership for that year.',
    examples: [{ expectedAmountCents: 2000, version: 1 }],
  })

export type SetFeeInput = z.infer<typeof setFeeSchema>

export const recordFeePaymentSchema = z
  .object({
    kind: membershipPaymentKindSchema.default('payment'),
    amountCents: z
      .number()
      .int()
      .refine((value) => value !== 0, 'amount must be non-zero'),
    method: manualMembershipPaymentMethodSchema,
    paidAt: z.coerce.date(),
    note: z.string().nullish(),
    year: membershipYearNumberSchema.optional(),
    category: membershipCategorySchema.optional(),
  })
  .refine(
    (data) => data.kind === 'adjustment' || data.amountCents > 0,
    'a payment must be positive; use kind "adjustment" for a correction',
  )
  .meta({
    title: 'RecordFeePayment',
    description:
      'Record a membership-fee payment (positive) or an adjustment (any non-zero) for a year ' +
      '(the current year unless `year` is sent). A payment for a year with no membership ' +
      'creates it and needs a `category`, at the current amount of that category; an ' +
      'adjustment needs an existing membership (404 otherwise).',
    examples: [{ kind: 'payment', amountCents: 1000, method: 'cash', paidAt: '2026-09-02' }],
  })

export type RecordFeePaymentInput = z.infer<typeof recordFeePaymentSchema>

export const feePaymentsListSchema = z.array(memberPaymentSchema).meta({
  title: 'FeePaymentsList',
  description: 'All recorded payments and adjustments against a member’s membership of a year',
})

// -------------------------------------------------------------------------------------------------
// Roles and lifecycle
// -------------------------------------------------------------------------------------------------

export const setMemberRolesSchema = z
  .object({
    roles: z.array(userRoleSchema).min(1),
    version: z.number().int(),
  })
  .meta({
    title: 'SetMemberRoles',
    description:
      'Replace a member’s access roles. Every member keeps "member"; adding "admin" grants the back office.',
    examples: [{ roles: ['member', 'admin'], version: 1 }],
  })

export type SetMemberRolesInput = z.infer<typeof setMemberRolesSchema>

export const terminateMemberSchema = z
  .object({
    reason: z.string().min(1),
    version: z.number().int(),
  })
  .meta({
    title: 'TerminateMember',
    description: 'Terminate a member with a reason (admin action)',
    examples: [{ reason: 'Moved away', version: 1 }],
  })

export type TerminateMemberInput = z.infer<typeof terminateMemberSchema>

export const selfTerminateSchema = z
  .object({ confirm: z.literal(true) })
  .meta({ title: 'SelfTerminate', description: 'A member ending their own membership' })

export type SelfTerminateInput = z.infer<typeof selfTerminateSchema>

export const reactivateMemberSchema = z
  .object({ version: z.number().int() })
  .meta({ title: 'ReactivateMember', description: 'Return a terminated member to active' })

export type ReactivateMemberInput = z.infer<typeof reactivateMemberSchema>

// -------------------------------------------------------------------------------------------------
// List query params
// -------------------------------------------------------------------------------------------------

export const enabledMemberSortingKeys = ['createdAt', 'name'] as const
export const memberSortingSchema = createSortingQueryStringSchema(enabledMemberSortingKeys)
export type MemberSorting = z.infer<typeof memberSortingSchema>

export const enabledMemberFilteringKeys = ['status', 'feeState', 'role', 'q'] as const
export const memberFilteringSchema = createFilterQueryStringSchema(enabledMemberFilteringKeys)
export type MemberFiltering = z.infer<typeof memberFilteringSchema>

export const memberPaginationSchema = createPaginationQuerySchema()
export type MemberPagination = z.infer<typeof memberPaginationSchema>

// -------------------------------------------------------------------------------------------------
// The yearly membership, as a purchase sees it
// -------------------------------------------------------------------------------------------------

export const membershipFeeAmountsSchema = z
  .object({
    householdAmountCents: z.number().int().positive(),
    singleAmountCents: z.number().int().positive(),
  })
  .meta({
    title: 'MembershipFeeAmounts',
    description:
      'The two yearly membership amounts of the cooperative, in cents. A change applies to ' +
      'memberships recorded after it.',
    examples: [{ householdAmountCents: 1000, singleAmountCents: 500 }],
  })

export type MembershipFeeAmounts = z.infer<typeof membershipFeeAmountsSchema>

/** What a purchase shows: whether the year is due and the two amounts, in euros. */
export const membershipDueSchema = z
  .object({
    year: z.number().int(),
    isDue: z.boolean(),
    householdEur: z.number().positive(),
    singleEur: z.number().positive(),
  })
  .meta({
    title: 'MembershipDue',
    description:
      'Whether the current year’s membership is still to be paid with the next purchase, and ' +
      'the amount of each category, in euros',
    examples: [{ year: 2026, isDue: true, householdEur: 10, singleEur: 5 }],
  })

export type MembershipDue = z.infer<typeof membershipDueSchema>

/** The fee a purchase took. */
export const chargedMembershipSchema = z
  .object({
    year: z.number().int(),
    category: membershipCategorySchema,
    amountEur: z.number().positive(),
  })
  .meta({
    title: 'ChargedMembership',
    description: 'The yearly membership a purchase took from the member’s wallet',
    examples: [{ year: 2026, category: 'single', amountEur: 5 }],
  })

export type ChargedMembership = z.infer<typeof chargedMembershipSchema>
