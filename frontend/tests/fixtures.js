// Synthetic data only, no real client information (MR-14).

// One case as POST /api/upload returns it (backend UploadResponse.ParsedCase)
export function backendCase(overrides = {}) {
  return {
    id: 'case-1',
    resultType: 'CONVICTION',
    court: 'HamCo CP',
    caseNumber: 'B-1900000',
    charges: ['Possession of a Controlled Substance'],
    degrees: ['F5'],
    restitutionOwed: null,
    moneyOwed: null,
    convictionDate: '2020-03-14',
    sentence: null,
    finalDischargeDate: null,
    judgeName: 'Hon. A. Martinez',
    disposition: null,
    decisionDate: null,
    eligibility: 'Yes, seal',
    eligible: true,
    notes: null,
    ...overrides,
  }
}

export function backendResponse(overrides = {}) {
  return {
    client: { fullName: 'James T.', dateOfBirth: '1989-04-12', aliases: [] },
    cases: [backendCase()],
    warnings: [],
    ...overrides,
  }
}

// One case after uploadSpreadsheet() has mapped it for the UI
export function uiCase(overrides = {}) {
  return {
    id: 'case-1',
    category: 'CONVICTION',
    court: 'HamCo CP',
    courtForm: 'COMMON_PLEAS',
    caseNumber: 'B-1900000',
    charges: ['Possession of a Controlled Substance'],
    degrees: ['F5'],
    charge: 'Possession of a Controlled Substance',
    degree: 'F5',
    resultDate: '2020-03-14',
    judgeName: 'Hon. A. Martinez',
    eligible: true,
    action: 'SEAL',
    ...overrides,
  }
}

// A client with every field the court forms print filled in
export function fullClient(overrides = {}) {
  return {
    fullName: 'James T.',
    firstName: 'James',
    lastName: 'T.',
    dateOfBirth: '1989-04-12',
    aliases: ['Jimmy T.'],
    ssn: '900-00-1234',
    phoneNumber: '(513) 555-0142',
    email: 'james.t@example.com',
    address: {
      street: '123 Elm St',
      city: 'Cincinnati',
      state: 'OH',
      zipCode: '45202',
      futureAddressNote: '',
    },
    residentialHistory: ['Cincinnati, OH', 'Dayton, OH'],
    employment: { isEmployed: true, currentEmployer: 'Example Co.', incomeSourcesIfUnemployed: '' },
    primaryReason: 'EMPLOYMENT',
    otherReasonExplanation: '',
    ...overrides,
  }
}

// Makes globalThis.fetch resolve with the given JSON body
export function mockFetchJson(body, { ok = true, status = 200 } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok,
    status,
    json: () => Promise.resolve(body),
  })
}

export function xlsxFile(name = 'client.xlsx') {
  return new File(['fake'], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
