/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
}

describe('ICP and Public Security filing footer integration', () => {
  it('IcpFooter.vue reads VITE_ICP_NUMBER and VITE_PSB_ICP_NUMBER, renders each independently, links safely, and follows Tailwind/contrast rules', () => {
    const source = readSource('../src/components/ui/IcpFooter.vue');

    expect(source).toContain('import.meta.env.VITE_ICP_NUMBER');
    expect(source).toContain('import.meta.env.VITE_PSB_ICP_NUMBER');
    expect(source).toContain('v-if="icpNumber || psbNumber"');
    expect(source).toContain('v-if="icpNumber"');
    expect(source).toContain('v-if="psbNumber"');
    expect(source).toContain('flex flex-wrap items-center justify-center gap-x-3 gap-y-1');
    expect(source).toContain('href="https://beian.miit.gov.cn/"');
    expect(source).toContain(':href="psbHref"');
    expect(source).toContain("psbNumber.value.replace(/\\D/g, '')");
    expect(source).toContain('https://beian.mps.gov.cn/#/query/webSearch?code=${digits}');
    expect(source).toContain("'https://beian.mps.gov.cn/#/query/webSearch'");
    expect((source.match(/target="_blank"/g) || []).length).toBe(2);
    expect((source.match(/rel="noopener noreferrer"/g) || []).length).toBe(2);
    expect(source).toContain('text-[12px]');
    expect(source).toContain('text-slate-500');
    expect(source).not.toContain('text-slate-400');
    expect(source).not.toContain('<style');
  });

  it('ui barrel exports IcpFooter', () => {
    const indexSource = readSource('../src/components/ui/index.ts');

    expect(indexSource).toContain("export { default as IcpFooter } from './IcpFooter.vue';");
  });

  it('vite-env.d.ts declares both VITE_ICP_NUMBER and VITE_PSB_ICP_NUMBER', () => {
    const envDts = readSource('../src/vite-env.d.ts');

    expect(envDts).toContain('readonly VITE_ICP_NUMBER?: string;');
    expect(envDts).toContain('readonly VITE_PSB_ICP_NUMBER?: string;');
  });

  it('LoginView.vue imports and renders <IcpFooter />', () => {
    const source = readSource('../src/views/LoginView.vue');

    expect(source).toMatch(/import\s*\{[^}]*\bIcpFooter\b[^}]*\}\s*from\s*'\.\.\/components\/ui'/);
    expect(source).toContain('<IcpFooter />');
  });

  it('RegisterView.vue imports and renders <IcpFooter />', () => {
    const source = readSource('../src/views/RegisterView.vue');

    expect(source).toMatch(/import\s*\{[^}]*\bIcpFooter\b[^}]*\}\s*from\s*'\.\.\/components\/ui'/);
    expect(source).toContain('<IcpFooter />');
  });

  it('cloudbuild-scf.yaml defines and passes both _VITE_ICP_NUMBER and _VITE_PSB_ICP_NUMBER', () => {
    const yaml = readSource('../../deploy/dream-frontend/cloudbuild-scf.yaml');

    expect(yaml).toContain('_VITE_ICP_NUMBER: ""');
    expect(yaml).toContain('- "VITE_ICP_NUMBER=$_VITE_ICP_NUMBER"');
    expect(yaml).toContain('_VITE_PSB_ICP_NUMBER: ""');
    expect(yaml).toContain('- "VITE_PSB_ICP_NUMBER=$_VITE_PSB_ICP_NUMBER"');
  });
});
