import { MikroOrmModule } from '@mikro-orm/nestjs'
import { Module } from '@nestjs/common'
import { EmailModule } from '../email/email.module'
import { WalletModule } from '../wallet/wallet.module'
import { MemberStatusChange } from './entities/member-status-change.entity'
import { MembershipFeeSetting } from './entities/membership-fee-setting.entity'
import { MembershipFee } from './entities/membership-fee.entity'
import { MembershipIntakeSetting } from './entities/membership-intake-setting.entity'
import { MembershipPayment } from './entities/membership-payment.entity'
import { Member } from './entities/member.entity'
import {
  AdminMembersController,
  MemberSelfController,
  MembershipFeeSettingsController,
  MembershipIntakeController,
} from './members.controller'
import { MembersMapper } from './members.mapper'
import { MembersService } from './members.service'
import { MembershipYearService } from './membership-year.service'

@Module({
  imports: [
    EmailModule,
    WalletModule,
    MikroOrmModule.forFeature([
      Member,
      MemberStatusChange,
      MembershipFee,
      MembershipFeeSetting,
      MembershipPayment,
      MembershipIntakeSetting,
    ]),
  ],
  controllers: [
    AdminMembersController,
    MemberSelfController,
    MembershipIntakeController,
    MembershipFeeSettingsController,
  ],
  providers: [MembersService, MembersMapper, MembershipYearService],
  exports: [MembersService, MembersMapper, MembershipYearService],
})
export class MembersModule {}
