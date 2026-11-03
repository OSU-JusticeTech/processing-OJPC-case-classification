export function clientFromSpreadsheet(client = {}) {
  const fullName = client.fullName ?? [client.firstName, client.lastName].filter(Boolean).join(' ')
  const nameParts = fullName.trim().split(/\s+/).filter(Boolean)

  return {
    ...client,
    fullName,
    firstName: client.firstName ?? nameParts[0] ?? '',
    lastName: client.lastName ?? nameParts.slice(1).join(' '),
    dateOfBirth: client.dateOfBirth ?? '',
    aliases: Array.isArray(client.aliases) ? client.aliases : [],
    ssn: client.ssn ?? '',
    phoneNumber: client.phoneNumber ?? '',
    email: client.email ?? '',
    residentialHistory: Array.isArray(client.residentialHistory) ? client.residentialHistory : [],
    address: {
      street: '',
      city: '',
      state: '',
      zipCode: '',
      movingBeforeHearing: false,
      futureAddressNote: '',
      ...client.address,
    },
    employment: {
      isEmployed: null,
      currentEmployer: '',
      incomeSourcesIfUnemployed: '',
      ...client.employment,
    },
    primaryReason: client.primaryReason ?? '',
    otherReasonExplanation: client.otherReasonExplanation ?? '',
  }
}

// Drops blank lines left over from editing a one-per-line textarea
export function cleanLines(lines = []) {
  return lines.map((line) => line.trim()).filter(Boolean)
}

export function fullNameFromParts(firstName, lastName) {
  return [firstName.trim(), lastName.trim()].filter(Boolean).join(' ')
}

export function maskSsn(ssn) {
  const digits = (ssn ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? `•••-••-${digits.slice(-4)}` : ''
}

export function validateClientInfo(client) {
  const errors = {}
  const requireValue = (field, value, label) => {
    if (!value?.trim()) errors[field] = `${label} is required.`
  }

  requireValue('firstName', client.firstName, 'First name')
  requireValue('lastName', client.lastName, 'Last name')

  if (!client.dateOfBirth) {
    errors.dateOfBirth = 'Date of birth is required.'
  } else {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(client.dateOfBirth)
    const [, yearText, monthText, dayText] = match ?? []
    const year = Number(yearText)
    const month = Number(monthText)
    const day = Number(dayText)
    const birthDate = match ? new Date(year, month - 1, day) : null
    const today = new Date()
    const isValidDate = birthDate &&
      birthDate.getFullYear() === year &&
      birthDate.getMonth() === month - 1 &&
      birthDate.getDate() === day
    const todayAtMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    if (!isValidDate || birthDate > todayAtMidnight) {
      errors.dateOfBirth = 'Enter a valid date of birth that is not in the future.'
    }
  }

  const ssn = client.ssn?.trim() ?? ''
  if (!/^(?:\d{9}|\d{3}-\d{2}-\d{4})$/.test(ssn)) {
    errors.ssn = 'Enter all 9 digits of the Social Security number.'
  }

  const phone = client.phoneNumber?.trim() ?? ''
  const phoneDigits = phone.replace(/\D/g, '')
  if (!/^\+?[\d\s().-]+$/.test(phone) || !(phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1')))) {
    errors.phoneNumber = 'Enter a valid 10-digit phone number, optionally preceded by 1.'
  }

  const email = client.email?.trim() ?? ''
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Enter a valid email address.'
  }

  requireValue('street', client.address?.street, 'Street address')
  requireValue('city', client.address?.city, 'City')
  if (!/^[A-Z]{2}$/.test(client.address?.state ?? '')) {
    errors.state = 'Enter a 2-letter state abbreviation.'
  }
  if (!/^\d{5}(?:-\d{4})?$/.test(client.address?.zipCode ?? '')) {
    errors.zipCode = 'Enter a 5-digit ZIP code, optionally followed by 4 digits.'
  }
  if (client.address?.movingBeforeHearing) {
    requireValue('futureAddressNote', client.address.futureAddressNote, 'New address before the hearing')
  }

  if (!client.residentialHistory?.some((city) => city.trim())) {
    errors.residentialHistory = 'Enter at least one city lived in since age 18.'
  }

  if (typeof client.employment.isEmployed !== 'boolean') {
    errors.isEmployed = 'Select an employment status.'
  } else if (client.employment.isEmployed) {
    requireValue('currentEmployer', client.employment.currentEmployer, 'Current employer')
  } else {
    requireValue('incomeSourcesIfUnemployed', client.employment.incomeSourcesIfUnemployed, 'Income sources')
  }

  if (!['EMPLOYMENT', 'HOUSING', 'EDUCATION', 'OTHER'].includes(client.primaryReason)) {
    errors.primaryReason = 'Select a primary reason for the request.'
  } else if (client.primaryReason === 'OTHER') {
    requireValue('otherReasonExplanation', client.otherReasonExplanation, 'Reason explanation')
  }

  return errors
}
