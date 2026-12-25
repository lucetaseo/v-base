// 데이터 가져오기 양식 엑셀을 public/templates 에 만듭니다 (칸 정의: src/utils/importTemplates.js)
//   실행: npm run templates (frontend 폴더)
import { mkdirSync, writeFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { TEMPLATES, buildTemplateWorkbook, hasLightingTemplate } from '../src/utils/importTemplates.js';

const dir = new URL('../public/templates/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const kind of Object.keys(TEMPLATES)) {
  for (const lighting of [false, true]) {
    if (lighting && !hasLightingTemplate(kind)) continue;
    const file = new URL(`${kind}${lighting ? '-lighting' : ''}.xlsx`, dir).pathname; // -lighting: 조명 업체용 (구분 예시만 다름)
    writeFileSync(file, XLSX.write(buildTemplateWorkbook(kind, lighting), { type: 'buffer', bookType: 'xlsx', compression: true }));
    console.log(`✔ ${file}`);
  }
}
