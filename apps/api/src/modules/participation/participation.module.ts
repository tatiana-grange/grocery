import { MikroOrmModule } from '@mikro-orm/nestjs'
import { Module } from '@nestjs/common'
import { EmailModule } from '../email/email.module'
import { MembersModule } from '../members/members.module'
import { SlotSignup } from './entities/slot-signup.entity'
import { Slot } from './entities/slot.entity'
import { AdminSlotsController, MemberSlotsController } from './participation.controller'
import { ParticipationMapper } from './participation.mapper'
import { ParticipationService } from './participation.service'
import { SlotOrderMailService } from './slot-order-mail.service'

@Module({
  imports: [MikroOrmModule.forFeature([Slot, SlotSignup]), MembersModule, EmailModule],
  controllers: [AdminSlotsController, MemberSlotsController],
  providers: [ParticipationService, ParticipationMapper, SlotOrderMailService],
  exports: [ParticipationService, SlotOrderMailService],
})
export class ParticipationModule {}
