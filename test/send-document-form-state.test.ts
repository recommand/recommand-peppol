import { describe, expect, it } from 'bun:test';
import {
  fillDefaults,
  hasUserInput,
  setDocumentField,
  toSendPayload,
  updateFormDocument,
} from '../components/send-document/document-updates';
import { sentEmailIndex } from '../components/send-document/email-options';
import { isMissingValueMessage } from '../components/send-document/send-errors';

describe('toSendPayload', () => {
  it('sends an empty recipient as null and trims a filled one', () => {
    expect(toSendPayload({ recipient: '  ' }).recipient).toBeNull();
    expect(toSendPayload({ recipient: ' 0208:0123456749 ' }).recipient).toBe('0208:0123456749');
  });
});

describe('hasUserInput', () => {
  // As the invoice form fills in a new document: first the dates, then the
  // number and account suggested for the company.
  const defaults = [
    updateFormDocument(
      fillDefaults(() => ({
        invoiceNumber: '',
        issueDate: '2026-12-10',
        dueDate: '2027-01-09',
        lines: [],
        attachments: [],
      })),
    ),
    updateFormDocument((prev) => ({
      ...prev,
      seller: { name: 'Own company', street: 'Street 1' },
    })),
    updateFormDocument(
      fillDefaults((prev) => ({
        ...prev,
        invoiceNumber: 'INV-2',
        paymentMeans: [{ paymentMethod: 'credit_transfer', reference: '', iban: 'BE00' }],
      })),
    ),
  ].reduce((form, update) => update(form), {
    documentType: 'invoice',
    recipient: '',
    document: { invoiceNumber: '', lines: [] },
  } as any);
  const edit = (field: string, value: unknown) =>
    updateFormDocument(setDocumentField(field, value))(defaults);

  it('ignores what the form fills in by itself', () => {
    expect(hasUserInput(defaults, 'buyer')).toBe(false);
  });

  it('counts a recipient, a line or the buyer', () => {
    expect(hasUserInput({ ...defaults, recipient: '0208:1' }, 'buyer')).toBe(true);
    expect(
      hasUserInput(
        { ...defaults, document: { ...defaults.document, lines: [{ name: '' }] } },
        'buyer',
      ),
    ).toBe(true);
    expect(
      hasUserInput(
        { ...defaults, document: { ...defaults.document, buyer: { name: 'A' } } },
        'buyer',
      ),
    ).toBe(true);
  });

  it('counts a chosen document language', () => {
    expect(hasUserInput({ ...defaults, language: 'fr' }, 'buyer')).toBe(true);
    expect(hasUserInput({ ...defaults, language: undefined }, 'buyer')).toBe(false);
  });

  it('counts a changed number, date or payment means', () => {
    expect(hasUserInput(edit('invoiceNumber', 'INV-9'), 'buyer')).toBe(true);
    expect(hasUserInput(edit('issueDate', '2026-12-01'), 'buyer')).toBe(true);
    expect(hasUserInput(edit('dueDate', '2027-02-01'), 'buyer')).toBe(true);
    expect(
      hasUserInput(
        edit('paymentMeans', [
          { paymentMethod: 'credit_transfer', reference: '+++1+++', iban: 'BE00' },
        ]),
        'buyer',
      ),
    ).toBe(true);
  });

  it('ignores a field changed back to what the form filled in', () => {
    const changed = edit('invoiceNumber', 'INV-9');
    expect(
      hasUserInput(
        updateFormDocument(setDocumentField('invoiceNumber', 'INV-2'))(changed),
        'buyer',
      ),
    ).toBe(false);
  });

  it('counts a number typed into a document without a suggestion', () => {
    const form = { documentType: 'invoice', document: { invoiceNumber: '' } } as any;
    expect(hasUserInput(form, 'buyer')).toBe(false);
    expect(
      hasUserInput(updateFormDocument(setDocumentField('invoiceNumber', 'A-1'))(form), 'buyer'),
    ).toBe(true);
  });

  it('counts the seller only on a self-billing document', () => {
    expect(hasUserInput(defaults, 'seller')).toBe(true);
  });

  it('counts raw XML', () => {
    expect(hasUserInput({ documentType: 'xml', document: '<Invoice/>' } as any, 'buyer')).toBe(
      true,
    );
    expect(hasUserInput({ documentType: 'xml', document: '' } as any, 'buyer')).toBe(false);
  });
});

describe('sentEmailIndex', () => {
  it('counts only the addresses that are sent', () => {
    const emails = ['', 'a@example.com', '', 'b@example.com'];
    expect(sentEmailIndex(emails, 0)).toBeNull();
    expect(sentEmailIndex(emails, 1)).toBe(0);
    expect(sentEmailIndex(emails, 3)).toBe(1);
  });
});

describe('isMissingValueMessage', () => {
  it('recognises the schema messages for a missing value', () => {
    expect(isMissingValueMessage('Required')).toBe(true);
    expect(isMissingValueMessage('Expected string, received null')).toBe(true);
    expect(isMissingValueMessage('Expected string, received undefined')).toBe(true);
    expect(isMissingValueMessage('String must contain at least 1 character(s)')).toBe(true);
  });

  it('leaves other messages alone', () => {
    expect(isMissingValueMessage('Expected number, received string')).toBe(false);
    expect(isMissingValueMessage('[BR-CO-15] Invoice total amount with VAT = …')).toBe(false);
  });
});
