import { MikroOrmModule } from '@mikro-orm/nestjs'
import { Module } from '@nestjs/common'
import { InventoryModule } from '../inventory/inventory.module'
import { MembersModule } from '../members/members.module'
import { WalletModule } from '../wallet/wallet.module'
import { CartController } from './cart.controller'
import { CartService } from './cart.service'
import { CartLine } from './entities/cart-line.entity'
import { Cart } from './entities/cart.entity'
import { OrderLine } from './entities/order-line.entity'
import { Order } from './entities/order.entity'
import { OrdersMapper } from './orders.mapper'
import { OrdersService } from './orders.service'

@Module({
  // The cart splits each line by what is on the shelf, which lives in the inventory ledger.
  // The wallet gives the purchase guard that refuses a member whose balance is below zero.
  // The members module says whether the yearly membership is due with a checkout.
  imports: [
    MikroOrmModule.forFeature([Cart, CartLine, Order, OrderLine]),
    InventoryModule,
    MembersModule,
    WalletModule,
  ],
  controllers: [CartController],
  providers: [CartService, OrdersService, OrdersMapper],
  exports: [CartService, OrdersService],
})
export class OrdersModule {}
