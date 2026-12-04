import { describe, expect, it } from 'vitest';
import {
  cleanCompanyName,
  cleanPersonName,
  doesEmailDomainMatchCompany,
  isPersonalEmail,
  normalizeEmail,
  validateEmail,
} from './leadCleaners.js';

describe('email validation & normalization', () => {
  it('normalizes whitespace and casing', () => {
    expect(normalizeEmail('  Alice.Smith@ACME.IO  ')).toBe('alice.smith@acme.io');
  });

  it('flags blank email as BLANK_EMAIL', () => {
    expect(validateEmail('')).toEqual({ valid: false, reason: 'BLANK_EMAIL' });
    expect(validateEmail('   ')).toEqual({ valid: false, reason: 'BLANK_EMAIL' });
    expect(validateEmail(null)).toEqual({ valid: false, reason: 'BLANK_EMAIL' });
  });

  it('flags malformed emails as INVALID_EMAIL', () => {
    expect(validateEmail('not-an-email')).toEqual({ valid: false, reason: 'INVALID_EMAIL' });
    expect(validateEmail('alice@localhost')).toEqual({ valid: false, reason: 'INVALID_EMAIL' });
    expect(validateEmail('alice @acme.com')).toEqual({ valid: false, reason: 'INVALID_EMAIL' });
    expect(validateEmail('@acme.com')).toEqual({ valid: false, reason: 'INVALID_EMAIL' });
  });

  it('accepts valid emails and extracts domain', () => {
    expect(validateEmail('Alice.Smith@Acme.io')).toEqual({
      valid: true,
      normalizedEmail: 'alice.smith@acme.io',
      emailDomain: 'acme.io',
    });
  });
});

describe('public/personal email exception', () => {
  it('drops personal email providers when company domain is different', () => {
    expect(isPersonalEmail('gmail.com', 'acme.com')).toBe(true);
    expect(isPersonalEmail('outlook.com', 'acme.io')).toBe(true);
    expect(isPersonalEmail('proton.me', null)).toBe(true);
  });

  it('keeps personal-provider email when its domain is also the company domain', () => {
    expect(isPersonalEmail('gmail.com', 'gmail.com')).toBe(false);
    expect(isPersonalEmail('icloud.com', 'https://www.icloud.com')).toBe(false);
  });

  it('keeps corporate domains', () => {
    expect(isPersonalEmail('acme.com', 'acme.com')).toBe(false);
  });
});

describe('domain matching', () => {
  it('matches exact domains', () => {
    expect(
      doesEmailDomainMatchCompany({ emailDomain: 'acme.com', companyDomain: 'https://www.acme.com/about' }),
    ).toBe(true);
  });

  it('allows reasonable TLD differences like acme.com and acme.io', () => {
    expect(
      doesEmailDomainMatchCompany({ emailDomain: 'acme.io', companyDomain: 'acme.com' }),
    ).toBe(true);
    expect(
      doesEmailDomainMatchCompany({ emailDomain: 'acme.co.uk', companyDomain: 'acme.com' }),
    ).toBe(true);
  });

  it('drops clear mismatches like lee@otherco.com for Acme', () => {
    expect(
      doesEmailDomainMatchCompany({
        emailDomain: 'otherco.com',
        companyDomain: 'acme.com',
        companyName: 'Acme Inc.',
      }),
    ).toBe(false);
    expect(
      doesEmailDomainMatchCompany({
        emailDomain: 'otherco.com',
        companyDomain: null,
        companyName: 'Acme Inc.',
      }),
    ).toBe(false);
  });
});

describe('person name cleaning', () => {
  it('removes honorifics with or without period and retains first word when >1 word remains', () => {
    expect(cleanPersonName('Dr. Jane Doe')).toBe('Jane');
    expect(cleanPersonName('Prof Alan Turing')).toBe('Alan');
    expect(cleanPersonName('Professor Maria Curie')).toBe('Maria');
    expect(cleanPersonName('Mr. John Smith')).toBe('John');
    expect(cleanPersonName('Mrs Sarah Connor')).toBe('Sarah');
    expect(cleanPersonName('Ms. Elena Gilbert')).toBe('Elena');
    expect(cleanPersonName('Miss Clara Oswald')).toBe('Clara');
    expect(cleanPersonName('Sir Isaac Newton')).toBe('Isaac');
  });

  it('removes emojis and symbols and retains first word when >1 word remains', () => {
    expect(cleanPersonName('🚀 Alice Johnson')).toBe('Alice');
    expect(cleanPersonName('★ Bob Miller ★')).toBe('Bob');
  });

  it('keeps full name when no prefix or symbol was removed', () => {
    expect(cleanPersonName('Jane Doe')).toBe('Jane Doe');
  });
});

describe('company suffix cleaning', () => {
  it('removes legal suffixes with commas or periods', () => {
    expect(cleanCompanyName('Acme, Inc.')).toBe('Acme');
    expect(cleanCompanyName('Globex LLC')).toBe('Globex');
    expect(cleanCompanyName('Initech Pte. Ltd.')).toBe('Initech');
    expect(cleanCompanyName('Soylent Co., Ltd.')).toBe('Soylent');
    expect(cleanCompanyName('Umbrella LLP')).toBe('Umbrella');
    expect(cleanCompanyName('Wayne Enterprises Ltd')).toBe('Wayne Enterprises');
  });

  it('removes marketing headlines after separators', () => {
    expect(cleanCompanyName('Acme Inc. - Powered by AI')).toBe('Acme');
    expect(cleanCompanyName('NovaCloud Ltd | #1 B2B Platform')).toBe('NovaCloud');
  });
});
