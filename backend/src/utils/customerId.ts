import crypto from 'crypto';

// New Customer IDs: 4 letters from the name + "-" + 6 random characters, e.g. MHMM-7K3QX9.
// The random part uses crypto and an alphabet without look-alike characters (no 0/O, 1/I/L),
// so IDs are hard to guess and easy to read out on the phone. Existing IDs are never changed.
export const CUSTOMER_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PREFIX_FILL = 'BCDFGHJKMNPQRSTVWXYZ';
export const CUSTOMER_ID_RANDOM_LENGTH = 6;

const randomChars = (alphabet: string, length: number) => {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet.charAt(crypto.randomInt(alphabet.length));
  return out;
};

export const customerIdPrefix = (name?: string) => {
  let prefix = '';
  if (name && name.trim()) {
    const clean = name.trim().toUpperCase().replace(/[^A-Z]/g, '');
    const consonants = clean.replace(/[AEIOU]/g, '');
    const source = consonants.length >= 4 ? consonants : clean;
    prefix = source.slice(0, 4);
  }
  if (prefix.length < 4) prefix += randomChars(PREFIX_FILL, 4 - prefix.length);
  return prefix;
};

export const newCustomerIdCandidate = (name?: string) =>
  `${customerIdPrefix(name)}-${randomChars(CUSTOMER_ID_ALPHABET, CUSTOMER_ID_RANDOM_LENGTH)}`;

// MongoDB duplicate key error (unique index on customerId)
export const isDuplicateKeyError = (e: any) => e?.code === 11000 || /E11000/.test(String(e?.message || ''));
