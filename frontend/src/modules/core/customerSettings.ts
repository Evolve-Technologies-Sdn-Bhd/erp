import { reactive } from 'vue'
import { api } from '@/api/http'
import type { CustomerSettings } from './types'

/**
 * Customer Settings (C18) as the customer screens follow them: names in capitals, +60 phones, simple credit, customers by
 * area, the new-customer credit. Read once per page load, and again after they are saved. Until they arrive (or when they
 * cannot be read) everything is off, which is the standard Core.
 */
export const customerSettings = reactive<CustomerSettings>({
  namesInCapitals: false,
  malaysianPhones: false,
  simpleCredit: false,
  areaNotBranch: false,
  postcodeRequired: false,
  newCreditTermDays: null,
  newCreditLimit: null,
})

let asked: Promise<void> | null = null

export function loadCustomerSettings(force = false): Promise<void> {
  if (force) asked = null
  asked ??= api<CustomerSettings>('/core/settings/customers', { silent: true })
    .then((s) => {
      Object.assign(customerSettings, {
        namesInCapitals: s.namesInCapitals,
        malaysianPhones: s.malaysianPhones,
        simpleCredit: s.simpleCredit,
        areaNotBranch: s.areaNotBranch,
        postcodeRequired: s.postcodeRequired === true,
        newCreditTermDays: s.newCreditTermDays,
        newCreditLimit: s.newCreditLimit,
      })
    })
    .catch(() => {
      asked = null
    })
  return asked ?? Promise.resolve()
}

/** The digits after +60, for a phone kept as +60…, or typed as 01… or 60… */
export function localDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.startsWith('60') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits
}
