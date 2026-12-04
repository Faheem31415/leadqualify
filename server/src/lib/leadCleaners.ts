export const PERSONAL_EMAIL_PROVIDERS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
]);

const EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeEmail(rawEmail?: string | null): string {
  if (!rawEmail) return '';
  return rawEmail.trim().toLowerCase();
}

export function validateEmail(
  rawEmail?: string | null,
): { valid: true; normalizedEmail: string; emailDomain: string } | { valid: false; reason: 'BLANK_EMAIL' | 'INVALID_EMAIL' } {
  const normalized = normalizeEmail(rawEmail);
  if (!normalized) {
    return { valid: false, reason: 'BLANK_EMAIL' };
  }
  if (normalized.length > 254 || !EMAIL_REGEX.test(normalized)) {
    return { valid: false, reason: 'INVALID_EMAIL' };
  }
  const atIndex = normalized.lastIndexOf('@');
  const domain = normalized.slice(atIndex + 1);
  const tld = domain.split('.').pop() ?? '';
  if (tld.length < 2) {
    return { valid: false, reason: 'INVALID_EMAIL' };
  }
  return { valid: true, normalizedEmail: normalized, emailDomain: domain };
}

export function extractDomainFromUrlOrDomain(raw?: string | null): string | null {
  if (!raw) return null;
  let value = raw.trim().toLowerCase();
  if (!value) return null;

  // Strip protocol if present
  value = value.replace(/^https?:\/\//, '');
  // Strip path/query/hash
  value = value.split('/')[0]?.split('?')[0]?.split('#')[0] ?? '';
  // Strip port
  value = value.split(':')[0] ?? '';
  // Strip leading www.
  value = value.replace(/^www\./, '');

  if (!value || !value.includes('.')) {
    return null;
  }
  return value;
}

const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.au',
  'net.au',
  'co.jp',
  'co.in',
  'com.br',
  'co.nz',
  'co.za',
]);

export function getDomainLabel(domain: string): string {
  const clean = domain.trim().toLowerCase().replace(/^www\./, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 1) return clean;

  const lastTwo = parts.slice(-2).join('.');
  if (parts.length >= 3 && MULTI_PART_TLDS.has(lastTwo)) {
    return parts[parts.length - 3] ?? '';
  }
  return parts[parts.length - 2] ?? '';
}

export function isPersonalEmail(emailDomain: string, companyDomain?: string | null): boolean {
  const normalizedEmailDomain = emailDomain.trim().toLowerCase();
  if (!PERSONAL_EMAIL_PROVIDERS.has(normalizedEmailDomain)) {
    return false;
  }
  // Keep a personal-provider email when its domain is also the company domain
  const normalizedCompanyDomain = extractDomainFromUrlOrDomain(companyDomain);
  if (normalizedCompanyDomain && normalizedCompanyDomain === normalizedEmailDomain) {
    return false;
  }
  return true;
}

export function doesEmailDomainMatchCompany(params: {
  emailDomain: string;
  companyDomain?: string | null;
  companyName?: string | null;
}): boolean {
  const emailDomain = params.emailDomain.trim().toLowerCase();
  const normalizedCompanyDomain = extractDomainFromUrlOrDomain(params.companyDomain);

  if (normalizedCompanyDomain) {
    if (emailDomain === normalizedCompanyDomain) {
      return true;
    }
    // Allow reasonable TLD differences (e.g., acme.com vs acme.io) or subdomains (mail.acme.com)
    const emailLabel = getDomainLabel(emailDomain);
    const companyLabel = getDomainLabel(normalizedCompanyDomain);
    if (emailLabel && companyLabel && emailLabel === companyLabel) {
      return true;
    }
    if (emailDomain.endsWith(`.${normalizedCompanyDomain}`) || normalizedCompanyDomain.endsWith(`.${emailDomain}`)) {
      return true;
    }
    return false;
  }

  // If no explicit companyDomain is provided, check against cleaned company name
  if (params.companyName) {
    const cleanedCompany = cleanCompanyName(params.companyName)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const emailLabel = getDomainLabel(emailDomain).replace(/[^a-z0-9]/g, '');
    if (cleanedCompany && emailLabel) {
      if (cleanedCompany === emailLabel) return true;
      if (cleanedCompany.includes(emailLabel) && emailLabel.length >= 3) return true;
      if (emailLabel.includes(cleanedCompany) && cleanedCompany.length >= 3) return true;
    }
    return false;
  }

  // Neither companyDomain nor companyName available -> cannot prove mismatch
  return true;
}

const TITLE_PREFIX_REGEX = /^(?:dr|prof|professor|mr|mrs|ms|miss|sir)\.?(?=\s|$)/i;
const EMOJI_AND_SYMBOL_REGEX = /[^\p{L}\p{N}\s'-]/gu;

export function cleanPersonName(rawName?: string | null): string {
  if (!rawName) return '';
  let text = rawName.trim();
  if (!text) return '';

  let removedPrefixOrSymbol = false;

  // Check and remove honorific prefixes iteratively
  while (TITLE_PREFIX_REGEX.test(text)) {
    text = text.replace(TITLE_PREFIX_REGEX, '').trim();
    removedPrefixOrSymbol = true;
  }

  // Remove emojis and symbols (preserving letters, numbers, spaces, hyphens, apostrophes)
  const withoutSymbols = text
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (withoutSymbols !== text.replace(/\s+/g, ' ').trim()) {
    removedPrefixOrSymbol = true;
  }

  // Also check if original had emojis/symbols before prefix stripping
  if (EMOJI_AND_SYMBOL_REGEX.test(rawName.trim())) {
    removedPrefixOrSymbol = true;
  }

  const words = withoutSymbols.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';

  if (removedPrefixOrSymbol && words.length > 1) {
    return words[0] ?? '';
  }

  return words.join(' ');
}

const MARKETING_SEPARATOR_REGEX = /\s+(?:-|–|—|\|)\s+.*$/;
const COMPANY_SUFFIX_REGEX =
  /(?:,?\s+(?:pvt\.?\s*ltd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?|ltd\.?|inc\.?|llp\.?|llc\.?|corp\.?|corporation|gmbh|plc|lp|co\.?))+\s*$/i;

export function cleanCompanyName(rawCompany?: string | null): string {
  if (!rawCompany) return '';
  let text = rawCompany.trim();
  if (!text) return '';

  // Remove marketing headlines after separators (e.g., "Acme - Powered by AI")
  text = text.replace(MARKETING_SEPARATOR_REGEX, '').trim();

  // Remove trailing legal suffixes with commas or periods
  let prev: string;
  do {
    prev = text;
    text = text.replace(COMPANY_SUFFIX_REGEX, '').trim();
  } while (text !== prev && text.length > 0);

  // Strip trailing punctuation/commas left over
  text = text.replace(/[,.\s]+$/, '').trim();
  return text;
}
