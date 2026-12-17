import type { ReactElement } from 'react'
import { EmailList } from './email-list'

export interface OrderLineData {
  productName: string
  quantity: number
  unit: string
}

/** The lines of an order as a list: "Farine T65 : 10 kg". Shared by the supplier and member mails. */
export function OrderLines({ lines }: { lines: OrderLineData[] }): ReactElement {
  return (
    <EmailList items={lines.map((line) => `${line.productName} : ${line.quantity} ${line.unit}`)} />
  )
}
