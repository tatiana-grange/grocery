import type { ReactElement } from 'react'
import { EmailLayout, EmailParagraph, type EmailBrand } from './_components/email-layout'
import { OrderLines, type OrderLineData } from './_components/order-lines'
import { emailSamples, PREVIEW_BRAND } from './email-samples'

export interface PickupOrderMemberEmailData {
  memberName: string
  supplierName: string
  /** The role label of the slot. */
  slotRole: string
  /** The day and the times of the slot in Paris time, as French text. */
  slotWhen: string
  lines: OrderLineData[]
  /** The supplier's contact fields. A blank one shows no line. */
  contactName?: string | null
  contactPhone?: string | null
  address?: string | null
}

/** The mail to a member signed up on a slot where an order is collected. It holds no price. */
export default function PickupOrderMember({
  brand,
  memberName,
  supplierName,
  slotRole,
  slotWhen,
  lines,
  contactName,
  contactPhone,
  address,
}: { brand: EmailBrand } & PickupOrderMemberEmailData): ReactElement {
  const contactLines = [
    { label: 'Contact', value: contactName },
    { label: 'Téléphone', value: contactPhone },
    { label: 'Adresse', value: address },
  ].filter((line): line is { label: string; value: string } => Boolean(line.value?.trim()))

  return (
    <EmailLayout brand={brand} preview={`Commande à récupérer : ${supplierName}`}>
      <EmailParagraph>{`Bonjour ${memberName},`}</EmailParagraph>
      <EmailParagraph>
        {`Vous êtes inscrit·e au créneau « ${slotRole} » : ${slotWhen}.`}
      </EmailParagraph>
      <EmailParagraph>
        {`La commande de ${brand.cooperativeName} chez ${supplierName} est partie. Récupérer la commande fait partie de ce créneau. Voici ce qu'il faut rapporter :`}
      </EmailParagraph>
      <OrderLines lines={lines} />
      {contactLines.length > 0 ? (
        <>
          <EmailParagraph>Pour la récupérer :</EmailParagraph>
          {contactLines.map((line) => (
            <EmailParagraph
              key={line.label}
            >{`${line.label} : ${line.value.trim()}`}</EmailParagraph>
          ))}
        </>
      ) : null}
      <EmailParagraph>Merci pour votre aide.</EmailParagraph>
    </EmailLayout>
  )
}

PickupOrderMember.PreviewProps = {
  brand: PREVIEW_BRAND,
  ...emailSamples.pickupOrderMember,
}
