import type { ReactElement } from 'react'
import { formatCount } from './_components/format-count'
import { EmailLayout, EmailParagraph, type EmailBrand } from './_components/email-layout'
import { OrderLines, type OrderLineData } from './_components/order-lines'
import { emailSamples, PREVIEW_BRAND } from './email-samples'

export interface SupplierOrderEmailData {
  supplierName: string
  /** The day of the order, as French text. */
  orderDay: string
  lines: OrderLineData[]
}

/** The order to a supplier. The CSV is attached by the caller. */
export default function SupplierOrder({
  brand,
  supplierName,
  orderDay,
  lines,
}: { brand: EmailBrand } & SupplierOrderEmailData): ReactElement {
  return (
    <EmailLayout brand={brand} preview={`Commande de ${brand.cooperativeName} — ${supplierName}`}>
      <EmailParagraph>Bonjour,</EmailParagraph>
      <EmailParagraph>
        {`Voici la commande de ${brand.cooperativeName} du ${orderDay} (${formatCount({ count: lines.length, one: 'ligne', many: 'lignes' })}).`}
      </EmailParagraph>
      <OrderLines lines={lines} />
      <EmailParagraph>Le détail est aussi dans le fichier CSV joint.</EmailParagraph>
      <EmailParagraph>Merci et bonne journée.</EmailParagraph>
    </EmailLayout>
  )
}

SupplierOrder.PreviewProps = {
  brand: { ...PREVIEW_BRAND, logoSrc: null },
  ...emailSamples.supplierOrder,
}
