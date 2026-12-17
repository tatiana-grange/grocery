import type { ReactElement } from 'react'
import { emailTheme } from './email-theme'

/** A bullet list of plain texts, in the body style of the mails. */
export function EmailList({ items }: { items: string[] }): ReactElement {
  return (
    <ul
      style={{
        margin: '0 0 16px',
        paddingLeft: '20px',
        fontFamily: emailTheme.sans,
        fontSize: '16px',
        lineHeight: '24px',
        color: emailTheme.text,
      }}
    >
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  )
}
