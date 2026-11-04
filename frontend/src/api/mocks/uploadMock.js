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
    aliases: [],
  },
  cases: [
    {
      id: 'case-1',
      category: 'CONVICTION',
      courtDivision: 'COMMON_PLEAS',
      caseNumber: 'B-1900000',
      charge: 'Possession of a Controlled Substance',
      degree: 'F5',
      resultType: 'CONVICTION',
      resultDate: '2020-03-14',
      judgeName: 'Hon. A. Martinez',
      eligible: true,
    },
    {
      id: 'case-2',
      category: 'CONVICTION',
      courtDivision: 'MUNICIPAL',
      caseNumber: 'C-18-CRB-000000',
      charge: 'Disorderly Conduct',
      degree: 'M4',
      resultType: 'CONVICTION',
      resultDate: '2018-08-02',
      judgeName: 'Hon. B. Lee',
      eligible: true,
    },
    {
      id: 'case-3',
      category: 'NON_CONVICTION',
      courtDivision: 'MUNICIPAL',
      caseNumber: 'C-21-CRB-000000',
      charge: 'Theft',
      degree: 'M1',
      resultType: 'NOT_GUILTY_DISMISSAL',
      resultDate: '2021-06-30',
      judgeName: '',
      eligible: true,
    },
  ],
  warnings: ['Case C-21-CRB-000000: judge name is blank in the spreadsheet.'],
}
