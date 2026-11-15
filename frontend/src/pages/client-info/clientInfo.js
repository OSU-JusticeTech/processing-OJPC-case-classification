export const US_STATES = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'],
  ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'],
  ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'],
  ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
  ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'],
  ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'],
  ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'],
  ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
  ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'],
  ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'],
  ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
]

const US_STATE_CODES = new Set(US_STATES.map(([code]) => code))

// Values match the backend PrimaryReason enum. A client may pick more than one.
export const REASONS = [
  ['EMPLOYMENT', 'Employment'],
  ['HOUSING', 'Housing'],
  ['EDUCATION', 'Education'],
  ['OTHER', 'Other'],
]

const REASON_VALUES = REASONS.map(([value]) => value)

// Accepts the reasons array, or an older single primaryReason value
function reasonsFromClient({ reasons, primaryReason }) {
  const values = Array.isArray(reasons) ? reasons : [primaryReason]
  return REASON_VALUES.filter((value) => values.includes(value))
}

export function clientFromSpreadsheet(client = {}) {
  const { primaryReason: _primaryReason, ...fields } = client
  const fullName = client.fullName ?? [client.firstName, client.lastName].filter(Boolean).join(' ')
  const nameParts = fullName.trim().split(/\s+/).filter(Boolean)

  return {
    ...fields,
    fullName,
    firstName: client.firstName ?? nameParts[0] ?? '',
    lastName: client.lastName ?? nameParts.slice(1).join(' '),
    dateOfBirth: client.dateOfBirth ?? '',
    aliases: Array.isArray(client.aliases) ? client.aliases : [],
    ssn: client.ssn ?? '',
    phoneNumber: formatPhoneNumber(client.phoneNumber),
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
      state: client.address?.state?.toUpperCase() ?? '',
      futureAddress: {
        street: '',
        city: '',
        state: '',
        zipCode: '',
        ...client.address?.futureAddress,
        state: client.address?.futureAddress?.state?.toUpperCase() ?? '',
      },
    },
    employment: {
      isEmployed: null,
      currentEmployer: '',
      incomeSourcesIfUnemployed: '',
      ...client.employment,
    },
    reasons: reasonsFromClient(client),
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

export function formatFutureAddress(address) {
  const future = address?.futureAddress ?? {}
  const street = future.street?.trim() ?? ''
  const city = future.city?.trim() ?? ''
  const state = future.state?.trim() ?? ''
  const zipCode = future.zipCode?.trim() ?? ''
  const cityLine = [street, city].filter(Boolean).join(', ')
  const regionLine = [state, zipCode].filter(Boolean).join(' ')
  const formatted = [cityLine, regionLine].filter(Boolean).join(', ')
  return formatted || address?.futureAddressNote?.trim() || ''
}

export function formatPhoneNumber(phoneNumber) {
  const value = String(phoneNumber ?? '')
  if (/[^+\d\s().-]/.test(value)) return value

  const digits = value.replace(/\D/g, '')
  if (!digits) return value.trim() ? value : ''

  const hasCountryCode = digits.length > 10 && digits.startsWith('1')
  const nationalNumber = hasCountryCode ? digits.slice(1) : digits
  const countryCode = hasCountryCode ? '1-' : ''
  if (nationalNumber.length <= 3) return `${countryCode}${nationalNumber}`
  if (nationalNumber.length <= 6) {
    return `${countryCode}${nationalNumber.slice(0, 3)}-${nationalNumber.slice(3)}`
  }
  return `${countryCode}${nationalNumber.slice(0, 3)}-${nationalNumber.slice(3, 6)}-${nationalNumber.slice(6, 10)}${nationalNumber.slice(10)}`
}

export function formatSsn(ssn) {
  const digits = (ssn ?? '').replace(/\D/g, '')
  if (digits.length <= 3) return digits
  if (digits.length <= 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5, 9)}${digits.slice(9)}`
}

export function maskSsn(ssn) {
  const digits = formatSsn(ssn).replace(/\D/g, '')
  if (digits.length === 0) return ''
  if (digits.length !== 9) return '•'.repeat(digits.length)
  return `•••-••-${digits.slice(-4)}`
}

export function missingClientInfoFields(client) {
  const missing = []
  const addIfMissing = (field, label, value) => {
    if (!value?.trim()) missing.push({ field, label })
  }

  addIfMissing('firstName', 'First name', client.firstName)
  addIfMissing('lastName', 'Last name', client.lastName)
  addIfMissing('dateOfBirth', 'Date of birth', client.dateOfBirth)
  addIfMissing('ssn', 'Social Security number', client.ssn)
  addIfMissing('phoneNumber', 'Phone number', client.phoneNumber)
  addIfMissing('email', 'Email address', client.email)
  addIfMissing('street', 'Street address', client.address?.street)
  addIfMissing('city', 'City', client.address?.city)
  addIfMissing('state', 'State', client.address?.state)
  addIfMissing('zipCode', 'ZIP code', client.address?.zipCode)
  if (client.address?.movingBeforeHearing) {
    const futureAddress = client.address.futureAddress
    addIfMissing('futureStreet', 'New street address', futureAddress?.street)
    addIfMissing('futureCity', 'New city', futureAddress?.city)
    addIfMissing('futureState', 'New state', futureAddress?.state)
    addIfMissing('futureZipCode', 'New ZIP code', futureAddress?.zipCode)
  }
  if (!client.residentialHistory?.some((city) => city.trim())) {
    missing.push({ field: 'residentialHistory', label: 'Cities lived in since age 18' })
  }

  if (typeof client.employment?.isEmployed !== 'boolean') {
    missing.push({ field: 'isEmployed', label: 'Employment status' })
  } else if (client.employment.isEmployed) {
    addIfMissing('currentEmployer', 'Current employer', client.employment.currentEmployer)
  } else {
    addIfMissing('incomeSourcesIfUnemployed', 'Income sources', client.employment.incomeSourcesIfUnemployed)
  }

  const reasons = client.reasons ?? []
  if (!reasons.some((reason) => REASON_VALUES.includes(reason))) {
    missing.push({ field: 'reasons', label: 'Reason(s) for request' })
  } else if (reasons.includes('OTHER')) {
    addIfMissing('otherReasonExplanation', 'Reason explanation', client.otherReasonExplanation)
  }

  return missing
}

export function validateClientInfo(client) {
  const errors = {}
  const validateAddress = (address, prefix = '') => {
    const street = address?.street?.trim() ?? ''
    const city = address?.city?.trim() ?? ''
    const state = address?.state?.trim() ?? ''
    const zipCode = address?.zipCode?.trim() ?? ''
    const field = (name) => `${prefix}${prefix ? name[0].toUpperCase() + name.slice(1) : name}`

    if (street && !/^\d+[A-Za-z]?(?:\s+|[-/]\s*)[A-Za-z0-9].*$/.test(street)) {
      errors[field('street')] = 'Enter a street number and street name.'
    }
    if (city && !/^(?=.*[A-Za-z])[A-Za-z .-]+$/.test(city)) {
      errors[field('city')] = 'Use letters, spaces, hyphens, and periods only.'
    }
    if (state && !US_STATE_CODES.has(state.toUpperCase())) {
      errors[field('state')] = 'Enter a valid 2-letter U.S. state code.'
    }
    if (zipCode && !/^\d{5}(?:-\d{4})?$/.test(zipCode)) {
      errors[field('zipCode')] = 'ZIP should be 5 digits or ZIP+4 (45202 or 45202-1234).'
    }
  }

  validateAddress(client.address)
  if (client.address?.movingBeforeHearing) {
    validateAddress(client.address.futureAddress, 'future')
  }

  const dateOfBirth = client.dateOfBirth?.trim() ?? ''
  if (dateOfBirth) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth)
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
  if (ssn && !/^(?:\d{9}|\d{3}-\d{2}-\d{4})$/.test(ssn)) {
    const ssnDigitCount = ssn.replace(/\D/g, '').length
    errors.ssn = ssnDigitCount === 9
      ? 'Enter the 9 digits with optional dashes (XXX-XX-XXXX).'
      : `Enter exactly 9 digits (${ssnDigitCount} entered).`
  }

  const phone = client.phoneNumber?.trim() ?? ''
  const phoneDigits = phone.replace(/\D/g, '')
  const hasValidPhoneCharacters = /^\+?[\d\s().-]+$/.test(phone)
  const hasValidPhoneLength = phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1'))
  if (phone && (!hasValidPhoneCharacters || !hasValidPhoneLength)) {
    errors.phoneNumber = hasValidPhoneLength
      ? 'Phone number may use digits, spaces, parentheses, periods, hyphens, and an optional leading +.'
      : `Enter 10 digits, or 11 digits starting with 1 (${phoneDigits.length} entered).`
  }

  const email = client.email?.trim() ?? ''
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Enter a valid email address.'
  }

  return errors
}
