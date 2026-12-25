// 품목마다 더 주문할 수량 (기능 stockOrder) — 0 이면 주문할 것 없음
//   계약에 쓸 수량(need)을 빼고도 부족 알림 수량(minQty)은 남도록, 이미 주문한 수량은 뺌
export function orderNeed(r, need = 0) {
  const left = r.qty - need; // 잡힌 계약에 다 쓰고 남는 수량
  const min = Number(r.minQty) || 0;
  const lack = left < 0 || (min > 0 && left <= min) ? Math.max(1, min - left) : 0;
  return Math.max(0, Math.ceil(lack - (r.ordered?.qty || 0)));
}
