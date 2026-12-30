// 설정 > AS 보증기간 (기능 asWarranty): 시공 구분마다 기본 기간, 다른 상품만 따로
import React, { useEffect, useState } from 'react';
import { companies, products as productsApi } from '../../api/index.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { companyCategories } from '../../constants.js';

// 개월 입력 한 칸 + 자주 쓰는 기간
function Months({ value, onChange, label }) {
  return (
    <span className="warranty-months">
      <input className="input-text text-right" inputMode="numeric" aria-label={`${label} 보증기간(개월)`} value={value || ''} placeholder="0" onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 3))} /> 개월
      {[12, 24, 36].map((m) => (
        <button key={m} type="button" className={Number(value) === m ? 'on' : ''} onClick={() => onChange(String(m))}>{m / 12}년</button>
      ))}
    </span>
  );
}

export default function WarrantyPage() {
  const { company, refresh, handleError } = useAuth();
  const [categories, setCategories] = useState(() => ({ ...(company?.warranty?.categories || {}) }));
  const [byProduct, setByProduct] = useState(() => ({ ...(company?.warranty?.products || {}) }));
  const [products, setProducts] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    productsApi.list().then(setProducts).catch(handleError);
  }, [handleError]);
  const change = (set, key, v) => {
    set((x) => ({ ...x, [key]: v }));
    setMsg('');
  };
  const save = async () => {
    setSaving(true);
    try {
      const w = await companies.saveWarranty({ categories, products: byProduct });
      setCategories(w.categories);
      setByProduct(w.products);
      await refresh();
      setMsg('저장했습니다.');
    } catch (e) {
      handleError(e);
    } finally {
      setSaving(false);
    }
  };
  const picked = products.filter((p) => byProduct[p.id] !== undefined);
  return (
    <div className="page-card">
      <h2>AS 보증기간</h2>
      <ul className="notice-list">
        <li>시공이 끝난 날(마지막 시공일)부터 셉니다. 기간이 남았으면 <b>무상</b>, 지났으면 <b>유상</b>으로 AS 접수 창·AS관리·기사모바일에 표시됩니다.</li>
        <li>계약서에 적은 AS 기간과 같게 넣어 주세요. 비워 두면 &apos;보증기간 안 정함&apos;으로 나옵니다.</li>
        <li>기간을 바꾸면 <b>이미 시공한 계약에도</b> 바뀐 기간이 적용됩니다.</li>
      </ul>
      <h3 className="section-title">시공 구분별 기본 기간</h3>
      {companyCategories(company).map((c) => (
        <div key={c} className="warranty-row">
          <b>{c}</b>
          <Months label={c} value={categories[c]} onChange={(v) => change(setCategories, c, v)} />
        </div>
      ))}
      <h3 className="section-title">기간이 다른 상품</h3>
      <p className="sub-text">예: 조명은 2년인데 실링팬만 3년일 때, 실링팬을 골라 따로 적습니다.</p>
      {picked.map((p) => (
        <div key={p.id} className="warranty-row">
          <b>{p.name} <small className="sub-text">{p.category}</small></b>
          <Months label={p.name} value={byProduct[p.id]} onChange={(v) => change(setByProduct, p.id, v)} />
          <button type="button" className="btn-text-danger" onClick={() => setByProduct(({ [p.id]: _gone, ...rest }) => rest)}>빼기</button>
        </div>
      ))}
      <select className="input-select" aria-label="기간이 다른 상품 넣기" value="" onChange={(e) => e.target.value && change(setByProduct, e.target.value, '')}>
        <option value="">+ 상품 넣기</option>
        {products.filter((p) => byProduct[p.id] === undefined).map((p) => (
          <option key={p.id} value={p.id}>{p.name} ({p.category})</option>
        ))}
      </select>
      {msg && <p className="text-done">{msg}</p>}
      <div className="form-bottom-btns">
        <button type="button" className="btn-dark-lg" disabled={saving} onClick={save}>저장</button>
      </div>
    </div>
  );
}
