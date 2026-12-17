import type { EntityManager } from '@mikro-orm/core'
import type { Logger } from '@nestjs/common'
import { describeError } from '../../common/error.util'
import type { RenderedEmail } from '../email/email-render'
import type { EmailService } from '../email/email.service'
import { findAdminAddresses } from './admin-addresses'

/**
 * Builds a notice, then sends one mail to each admin who has a real address. It never rejects:
 * a failure is logged with the label and nothing else, so a mail problem can never undo the
 * work behind it. Admins without an address are logged and skipped.
 */
export async function mailAdmins({
  em,
  email,
  logger,
  label,
  build,
}: {
  em: EntityManager
  email: EmailService
  logger: Logger
  label: string
  build: () => Promise<RenderedEmail>
}): Promise<void> {
  try {
    const notice = await build()
    const addresses = await findAdminAddresses(em, (user) =>
      logger.log(`${label}: admin ${user.id} has no e-mail address, skipped`),
    )
    const results = await Promise.allSettled(
      addresses.map((to) =>
        email.sendEmail({
          to,
          subject: notice.subject,
          content: notice.text,
          html: notice.html,
        }),
      ),
    )
    for (const result of results) {
      if (result.status === 'rejected') {
        logger.error(`${label}: an admin mail failed to send`)
      }
    }
  } catch (error) {
    logger.error(`${label} failed: ${describeError(error)}`)
  }
}
