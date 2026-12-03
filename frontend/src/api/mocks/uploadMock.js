// Mock data for frontend testing, so the backend doesn't need to be running.
// Match backend data shape in submission-api/src/main/dto/UploadResponse.java
// MOCK: stands in for POST /api/upload until the real endpoint exists.
// Synthetic data only, no real client information.
//
// DRAFT response shape, to confirm with CG (data model) and J (upload endpoint):
// {
//   client: { fullName: string, dateOfBirth: 'YYYY-MM-DD', aliases: string[] },
//   cases: [{
//     id: string,                 // unique per row; one case number can have several charges
//     category: 'CONVICTION' | 'NON_CONVICTION',   // which CHS table the row came from
//     courtDivision: 'COMMON_PLEAS' | 'MUNICIPAL',
//     caseNumber: string,
//     charge: string,
//     degree: string,
//     resultType: 'CONVICTION' | 'NOT_GUILTY_DISMISSAL' | 'BAIL_FORFEITURE',
//     resultDate: 'YYYY-MM-DD',
//     judgeName: string,          // '' if blank in the spreadsheet
//     eligible: boolean,
//   }],
//   warnings: string[],           // missing or unreadable values
// }
//
// Dates: check the spreadsheet's actual output and match that format here.
// Display should be MM/DD/YYYY.

export const mockUploadResponse = {
  client: {
    fullName: 'James T.',
    dateOfBirth: '1989-04-12',
    aliases: ['Jimmy T.'],
  },
  cases: [
    {
      id: '0b8e7c1a-3f2d-4c5e-9a10-1d2e3f4a5b61',
      resultType: 'CONVICTION',
      court: 'HamCo CP',
      caseNumber: 'B-1900000',
      charges: ['Possession of a Controlled Substance'],
      degrees: ['F5'],
      restitutionOwed: 'No',
      moneyOwed: 'No',
      convictionDate: '2020-03-14',
      sentence: 'Community control, 1 year',
      finalDischargeDate: '2021-03-14',
      judgeName: 'Hon. A. Martinez',
      disposition: null,
      decisionDate: null,
      eligibility: 'Yes, seal',
      eligible: true,
      notes: null,
    },
    {
      id: '5c9d2e4f-6a7b-4c8d-9e0f-2a3b4c5d6e72',
      resultType: 'CONVICTION',
      court: 'HamCo Muni',
      caseNumber: 'C-18-CRB-000000',
      charges: ['Disorderly Conduct'],
      degrees: ['M4'],
      restitutionOwed: 'No',
      moneyOwed: 'No',
      convictionDate: '2018-08-02',
      sentence: 'Fine',
      finalDischargeDate: '2018-08-02',
      judgeName: 'Hon. B. Lee',
      disposition: null,
      decisionDate: null,
      eligibility: 'Yes, expunge',
      eligible: true,
      notes: null,
    },
    {
      id: '9a1b3c5d-7e8f-4a0b-8c1d-3e4f5a6b7c83',
      resultType: 'NON_CONVICTION',
      court: 'HamCo Muni',
      caseNumber: 'C-21-CRB-000000',
      charges: ['Theft'],
      degrees: ['M1'],
      restitutionOwed: null,
      moneyOwed: null,
      convictionDate: null,
      sentence: null,
      finalDischargeDate: null,
      judgeName: null,
      disposition: 'Dismissed',
      decisionDate: '2021-06-30',
      eligibility: 'Yes, seal',
      eligible: true,
      notes: null,
    },
    {
      id: 'd4e6f8a0-1b2c-4d3e-8f4a-5b6c7d8e9f94',
      resultType: 'CONVICTION',
      court: 'HamCo Muni',
      caseNumber: 'C-19-TRD-000000',
      charges: ['Speeding'],
      degrees: ['MM'],
      restitutionOwed: 'No',
      moneyOwed: 'No',
      convictionDate: '2019-11-20',
      sentence: 'Fine',
      finalDischargeDate: '2019-11-20',
      judgeName: 'Hon. B. Lee',
      disposition: null,
      decisionDate: null,
      eligibility: 'No, TRD',
      eligible: false,
      notes: 'Traffic offenses are not eligible',
    },
  ],
  warnings: ['Case C-21-CRB-000000: judge name is blank in the spreadsheet.'],
}
