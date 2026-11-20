import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  GENERATED_PASSWORD_LENGTH,
  KNOWN_DEFAULT_PASSWORD,
  PASSWORD_ALPHABET,
  explicitPasswordError,
  generatePassword,
} from './passwords';
import { CreateUserDto, ResetPasswordDto } from './users.controller';

/**
 * The generator is the only credential-minting code in the users module, and
 * the DTO is the only gate on an admin-chosen password — so these tests are
 * about what each must GUARANTEE: every password typeable, unambiguous, and
 * never repeated; an explicit password at least as strong as the rule claims.
 * Pure functions only — the suite is DB-free by design.
 */

/** Characters people misread — the whole point of the custom alphabet. */
const AMBIGUOUS = ['I', 'O', 'l', 'o', '0', '1'];

const CLASSES: Array<[string, RegExp]> = [
  ['uppercase', /[A-Z]/],
  ['lowercase', /[a-z]/],
  ['digit', /[0-9]/],
  ['symbol', /[!@#$%^&*]/],
];

describe('generatePassword', () => {
  it('always produces the documented length', () => {
    for (let i = 0; i < 200; i++) {
      expect(generatePassword()).toHaveLength(GENERATED_PASSWORD_LENGTH);
    }
  });

  it('draws only from the alphabet it documents', () => {
    for (let i = 0; i < 200; i++) {
      for (const char of generatePassword()) {
        expect(PASSWORD_ALPHABET).toContain(char);
      }
    }
  });

  it('excludes the ambiguous characters it promises to exclude', () => {
    expect(AMBIGUOUS.filter((c) => PASSWORD_ALPHABET.includes(c))).toEqual([]);
    for (let i = 0; i < 200; i++) {
      const password = generatePassword();
      for (const c of AMBIGUOUS) {
        expect(password).not.toContain(c);
      }
    }
  });

  it('mixes every character class in every sample', () => {
    // The four guaranteed picks make this deterministic; the test pins it so a
    // refactor cannot silently drop a class from the guarantee.
    for (let i = 0; i < 100; i++) {
      const password = generatePassword();
      for (const [, re] of CLASSES) {
        expect(re.test(password)).toBe(true);
      }
    }
  });

  it('is unique across a large sample', () => {
    const sample = new Set<string>();
    for (let i = 0; i < 500; i++) sample.add(generatePassword());
    expect(sample.size).toBe(500);
  });
});

describe('explicitPasswordError', () => {
  it('accepts a 10-character password', () => {
    expect(explicitPasswordError('aB3!cdefgh')).toBeNull();
  });

  it('refuses anything shorter than 10 characters', () => {
    expect(explicitPasswordError('aB3!cdefg')).toBe(
      'Password must be at least 10 characters.',
    );
    expect(explicitPasswordError('')).toBe('Password must be at least 10 characters.');
  });

  it('refuses passwords that exceed bcrypt’s 72-byte UTF-8 input limit', () => {
    expect(explicitPasswordError('a'.repeat(73))).toBe(
      'Password must not exceed 72 UTF-8 bytes.',
    );
    expect(explicitPasswordError('😀'.repeat(19))).toBe(
      'Password must not exceed 72 UTF-8 bytes.',
    );
    expect(explicitPasswordError('😀'.repeat(18))).toBeNull();
  });

  it('refuses the well-known default, literally', () => {
    expect(explicitPasswordError(KNOWN_DEFAULT_PASSWORD)).toContain(
      'well-known default',
    );
    // A different string that merely starts the same way is still allowed.
    expect(explicitPasswordError(`${KNOWN_DEFAULT_PASSWORD}!`)).toBeNull();
    expect(explicitPasswordError('changeme_123')).toBeNull();
  });
});

describe('CreateUserDto', () => {
  it('enforces the same 10-character minimum as password resets', () => {
    const dto = plainToInstance(CreateUserDto, {
      email: 'new.user@example.test',
      name: 'New User',
      role: 'FACULTY',
      password: 'aB3!cdefg',
    });
    expect(validateSync(dto).map((e) => e.property)).toContain('password');
  });

  it('allows an omitted password so the server can generate one', () => {
    const dto = plainToInstance(CreateUserDto, {
      email: 'new.user@example.test',
      name: 'New User',
      role: 'FACULTY',
    });
    expect(validateSync(dto)).toEqual([]);
  });
});

describe('ResetPasswordDto', () => {
  it('allows an omitted newPassword', () => {
    expect(validateSync(new ResetPasswordDto())).toEqual([]);
  });

  it('requires a string when present', () => {
    const dto = plainToInstance(ResetPasswordDto, { newPassword: 12345678901 });
    const errors = validateSync(dto);
    expect(errors.map((e) => e.property)).toContain('newPassword');
  });

  it('enforces the 10-character floor', () => {
    const dto = plainToInstance(ResetPasswordDto, { newPassword: 'aB3!cdefg' });
    expect(validateSync(dto).map((e) => e.property)).toContain('newPassword');
  });

  it('trims a supplied password before validating it', () => {
    // 10 real characters padded to 14: valid, and stored trimmed — the value
    // the service hashes must not carry the padding.
    const dto = plainToInstance(ResetPasswordDto, { newPassword: '  aB3!cdefgh  ' });
    expect(dto.newPassword).toBe('aB3!cdefgh');
    expect(validateSync(dto)).toEqual([]);
  });
});
