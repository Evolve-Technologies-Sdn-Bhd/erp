/**
 * The printouts a Sales document can use (1 Dec 2026), named as Document Types (S30) shows them. The field sales
 * layout follows a client's template: company with the branch's address and bank details, a package as one line,
 * item descriptions, vouchers as lines, two signatures. Same numbers on every layout: only the look differs.
 */
export type PrintLayout = 'STANDARD' | 'FIELD';

export const PRINT_LAYOUTS: Record<string, readonly { key: PrintLayout; name: string }[]> = {
  INV: [
    { key: 'STANDARD', name: 'Tax invoice' },
    { key: 'FIELD', name: 'Field sales' },
  ],
  SO: [
    { key: 'STANDARD', name: 'Standard' },
    { key: 'FIELD', name: 'Field sales' },
  ],
};

/** The layout a document type's print template name stands for; any other name prints the standard one. */
export function printLayout(docType: string, printTemplate: string | null | undefined): PrintLayout {
  return PRINT_LAYOUTS[docType]?.find((l) => l.name === printTemplate)?.key ?? 'STANDARD';
}
