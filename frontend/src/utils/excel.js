// 엑셀 내려받기 도우미 — 표 모양 자료(rows: [{열이름: 값}])를 .xlsx 파일로 저장
//   여러 화면(자재요청·매입·영수증 요청 등)의 [엑셀] 버튼이 함께 씀
import * as XLSX from 'xlsx';
import { today } from './date.js';

// rows: 줄 목록, sheetName: 시트 이름, filePrefix: 파일 이름 앞부분 (뒤에 날짜가 붙음)
export function downloadExcel(rows, sheetName, filePrefix) {
  if (!rows.length) {
    alert('다운로드할 데이터가 없습니다.');
    return;
  }
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(workbook, `${filePrefix}_${today()}.xlsx`);
}
