import type { ReactElement } from 'react'
import { EmailButton } from './_components/email-button'
import {
  EmailLayout,
  EmailLinkFallback,
  EmailParagraph,
  type EmailBrand,
} from './_components/email-layout'
import { EmailList } from './_components/email-list'
import { emailSamples, PREVIEW_BRAND } from './email-samples'

export interface PickupOrderUnreachedAdminEmailData {
  supplierName: string
  slots: {
    slotRole: string
    /** The day and the times of the slot in Paris time, as French text. */
    slotWhen: string
    members: { name: string; reason: 'no_address' | 'mail_error' }[]
  }[]
  /** The back-office address of the order, absolute. */
  orderUrl: string
}

const REASON_TEXT = {
  no_address: "pas d'adresse e-mail",
  mail_error: "le serveur d'e-mail a refusé le message",
} as const

/** The mail to each admin when members on a pickup slot did not get the order. */
export default function PickupOrderUnreachedAdmin({
  brand,
  supplierName,
  slots,
  orderUrl,
}: { brand: EmailBrand } & PickupOrderUnreachedAdminEmailData): ReactElement {
  return (
    <EmailLayout brand={brand} preview={`Commande non transmise : ${supplierName}`}>
      <EmailParagraph>
        {`La commande de ${supplierName} est partie, mais des adhérents inscrits au retrait ne l'ont pas reçue par e-mail.`}
      </EmailParagraph>
      {slots.map((slot, slotIndex) => (
        <div key={slotIndex}>
          <EmailParagraph>{`${slot.slotRole}, ${slot.slotWhen} :`}</EmailParagraph>
          <EmailList
            items={slot.members.map((member) => `${member.name} : ${REASON_TEXT[member.reason]}`)}
          />
        </div>
      ))}
      <EmailParagraph>Transmettez-leur la commande vous-même.</EmailParagraph>
      <EmailButton href={orderUrl}>Voir la commande</EmailButton>
      <EmailLinkFallback url={orderUrl} />
    </EmailLayout>
  )
}

PickupOrderUnreachedAdmin.PreviewProps = {
  brand: PREVIEW_BRAND,
  ...emailSamples.pickupOrderUnreachedAdmin,
}
