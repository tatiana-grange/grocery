import type { Rel } from '@mikro-orm/core'
import { Entity, ManyToOne, OneToOne, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import { User } from '../../auth/auth.entity'
import { Product } from './product.entity'

/**
 * The week's composition of a product (a vegetable basket, for one): free text an admin
 * rewrites every week. One row per product, replaced in place, deleted when cleared: there is no
 * history. It sits in its own table so that writing it never touches the product row, whose
 * `version` guards the full product form.
 */
@Entity({ tableName: 'productComposition' })
export class ProductComposition {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' })
  id!: string

  @OneToOne(() => Product, { owner: true, fieldName: 'productId' })
  product!: Rel<Product>

  @Property({ type: 'text' })
  text!: string

  @Property()
  writtenAt!: Date

  @ManyToOne(() => User, { fieldName: 'writtenByUserId' })
  writtenByUser!: Rel<User>

  @Property()
  createdAt: Date = new Date()

  @Property({ onUpdate: () => new Date() })
  updatedAt: Date = new Date()
}
