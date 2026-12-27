/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
}

describe('Account gender 3-option contract (auth-core)', () => {
  it('ProfileView defines exactly 3 account gender options (male, female, unknown) and does not send undisclosed', () => {
    const source = readSource('../src/views/ProfileView.vue');

    const optionsMatch = source.match(/const genderOptions = computed[\s\S]*?\(\(\) => \[([\s\S]*?)\]\);/);
    expect(optionsMatch).not.toBeNull();
    const optionsBlock = optionsMatch![1];

    const values = Array.from(optionsBlock.matchAll(/value:\s*'([^']+)'/g)).map((m) => m[1]);
    expect(values).toEqual(['male', 'female', 'unknown']);
    expect(source).not.toContain("'undisclosed'");
    expect(optionsBlock).toContain("t('auth.profile.genderMale')");
    expect(optionsBlock).toContain("t('auth.profile.genderFemale')");
    expect(optionsBlock).toContain("t('auth.profile.genderUndisclosed')");
  });

  it('ProfileView normalizes invalid/empty gender values to unknown and keeps selection 3-way', () => {
    const source = readSource('../src/views/ProfileView.vue');

    expect(source).toContain('function normalizeAccountGender(value?: string): AccountGender');
    expect(source).toContain("if (value === 'male' || value === 'female' || value === 'unknown')");
    expect(source).toContain("return 'unknown';");
    expect(source).toContain("gender: 'unknown' as AccountGender");
    expect(source).toContain('editForm.gender = normalizeAccountGender(authStore.userInfo?.gender);');
    expect(source).toContain('gender: normalizeAccountGender(editForm.gender),');
    expect(source).toContain('@click="editForm.gender = opt.value"');
    expect(source).not.toContain("editForm.gender = editForm.gender === opt.value ? '' : opt.value");
  });

  it('src/api/auth.ts exports AccountGender and uses it on updateUser', () => {
    const authApiSource = readSource('../src/api/auth.ts');

    expect(authApiSource).toContain("export type AccountGender = 'male' | 'female' | 'unknown';");
    expect(authApiSource).toMatch(/export function updateUser\(data: \{[\s\S]*?gender\?: AccountGender;/);
  });

  it('src/stores/auth.ts types updateProfile gender as AccountGender', () => {
    const authStoreSource = readSource('../src/stores/auth.ts');

    expect(authStoreSource).toContain('type AccountGender,');
    expect(authStoreSource).toMatch(/async function updateProfile\(data: \{[\s\S]*?gender\?: AccountGender;/);
  });

  it('src/api/students.ts retains StudentGender = male | female | undisclosed unchanged', () => {
    const studentsApiSource = readSource('../src/api/students.ts');

    expect(studentsApiSource).toContain("export type StudentGender = 'male' | 'female' | 'undisclosed';");
  });
});
