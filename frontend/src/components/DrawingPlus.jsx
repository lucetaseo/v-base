// 도면 2단계 (기능 drawingPlus) 화면 조각 — DrawingEditor 가 씀
//   CircuitLayer: 회로(같은 스위치로 켜지는 조명) 색 선 · LayerToggles: 보기 층 켜고 끄기
//   CircuitPanel: 회로 목록(이름 바꾸기·풀기) · PresetPanel: 자주 쓰는 배치(저장·놓기·지우기)
import React from 'react';
import { LAYER_LABELS } from '../utils/drawingPlus.js';

// 회로 색 선 — 도면 위 % 좌표 그대로 (선 굵기는 확대해도 같게), 이름표는 첫 아이콘 옆
export function CircuitLayer({ paths }) {
  if (!paths.length) return null;
  return (
    <>
      <svg className="dwg-circuits" viewBox="0 0 100 100" preserveAspectRatio="none">
        {paths
          .filter((p) => p.points.length > 1)
          .map((p) => (
            <polyline key={p.name} points={p.points.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={p.color} strokeWidth="2.5" strokeDasharray="7 5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ))}
      </svg>
      {paths.map((p) => (
        <span key={p.name} className="dwg-circuit-tag" style={{ left: `${p.points[0].x}%`, top: `${p.points[0].y}%`, background: p.color }}>
          {p.name}
        </span>
      ))}
    </>
  );
}

// 보기 층 켜고 끄기 (조명 · 회로 · 도형·글자 · 치수)
export function LayerToggles({ layers, setLayers, hide = [] }) {
  return (
    <span className="dwg-layers">
      <span className="sub-text">보기</span>
      {LAYER_LABELS.filter(([k]) => !hide.includes(k)).map(([k, label]) => (
        <button key={k} type="button" className={`dwg-layer ${layers[k] ? 'on' : ''}`} onClick={() => setLayers({ ...layers, [k]: !layers[k] })} title={layers[k] ? '누르면 숨김' : '누르면 보임'}>
          {label}
        </button>
      ))}
    </span>
  );
}

// 회로 목록: 색 · 이름 · 아이콘 수, [이름 바꾸기] [풀기], 고른 아이콘으로 새 회로
export function CircuitPanel({ paths, canEdit, pickedCount, onNew, onRename, onClear, onSelect }) {
  return (
    <div className="dwg-plus-box">
      <b>회로</b> <span className="sub-text">같은 스위치로 켜지는 조명 묶음 — 고객 화면에는 안 보임</span>
      {!paths.length && <div className="sub-text">아직 회로가 없습니다. {canEdit ? '아이콘을 고르고 [＋ 새 회로 만들기]를 누르세요.' : ''}</div>}
      <ul className="dwg-circuit-list">
        {paths.map((p) => (
          <li key={p.name}>
            <span className="dwg-circuit-chip" style={{ background: p.color }} />
            <button type="button" className="btn-link" onClick={() => onSelect(p.name)} title="이 회로 아이콘 모두 고르기">
              {p.name}
            </button>{' '}
            <span className="sub-text">{p.count}개</span>
            {canEdit && (
              <>
                <button type="button" className="btn-link" onClick={() => onRename(p.name)}>이름 바꾸기</button>
                <button type="button" className="btn-link text-red" onClick={() => onClear(p.name)}>풀기</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <button type="button" className="btn-link" onClick={onNew} disabled={!pickedCount}>
          ＋ 새 회로 만들기{pickedCount ? ` (고른 아이콘 ${pickedCount}개)` : ' (아이콘을 먼저 고르세요)'}
        </button>
      )}
    </div>
  );
}

// 자주 쓰는 배치: 누르면 놓기 도구 → 도면을 누른 자리에 한 번에 / 고른 것 저장 / 지우기
export function PresetPanel({ presets, tool, pickedCount, onPick, onSave, onRemove }) {
  return (
    <div className="dwg-plus-box">
      <b>자주 쓰는 배치</b> <span className="sub-text">업체 전체가 같이 씀</span>
      {presets === null && <div className="sub-text">불러오는 중...</div>}
      {presets?.length === 0 && <div className="sub-text">저장한 배치가 없습니다. 아이콘·도형을 여러 개 고르고 [＋ 배치로 저장]을 누르세요.</div>}
      <div className="dwg-presets">
        {(presets || []).map((p) => (
          <span key={p.id} className={`dwg-preset ${tool === `preset:${p.id}` ? 'active' : ''}`}>
            <button type="button" onClick={() => onPick(p)} title={`${p.name} — 누른 뒤 도면에서 놓을 자리를 누르세요 (아이콘 ${p.icons.length} · 도형 ${p.shapes.length})`}>
              ▦ {p.name} <span className="sub-text">{p.icons.length + p.shapes.length}</span>
            </button>
            <button type="button" className="x" onClick={() => onRemove(p)} title="지우기">
              ×
            </button>
          </span>
        ))}
      </div>
      <button type="button" className="btn-link" onClick={onSave} disabled={!pickedCount}>
        ＋ 배치로 저장{pickedCount ? ` (고른 것 ${pickedCount}개)` : ' (아이콘·도형을 먼저 고르세요)'}
      </button>
    </div>
  );
}
