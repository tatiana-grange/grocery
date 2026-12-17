import { config } from '../config/env.config'

/** The back-office address of a supplier order, absolute when the web app address is known. */
export function buildSupplierOrderUrl(orderId: string): string {
  const base = config.clients.webApp.url.replace(/\/+$/, '')
  return `${base}/admin/purchasing/supplier-orders/${orderId}`
}
