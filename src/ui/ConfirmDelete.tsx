/**
 * 删除确认弹层
 *
 * 删除容器时必须让用户明确选择内容怎么办 —— 直接删掉是不可逆的，
 * 而静默保留又可能让用户以为规则也一起没了。
 *
 * 默认选中「保留」：删错了还能找回来，删没了找不回来。
 */

import { useState } from 'react';

export type DeleteMode = 'detach' | 'cascade';

interface Props {
  title: string;
  /** 被删对象的名字 */
  name: string;
  /** 会受影响的规则条数 */
  ruleCount: number;
  /** 会受影响的分组数（删项目时才有） */
  groupCount?: number;
  /** 保留时内容去哪儿，如「未分组」「未归档」 */
  detachLabel: string;
  onConfirm: (mode: DeleteMode) => void;
  onCancel: () => void;
}

export function ConfirmDelete({
  title,
  name,
  ruleCount,
  groupCount,
  detachLabel,
  onConfirm,
  onCancel,
}: Props) {
  const [mode, setMode] = useState<DeleteMode>('detach');
  const empty = ruleCount === 0 && !groupCount;

  return (
    <>
      <div className="modal__backdrop" onClick={onCancel} />
      <div className="modal modal--sm">
        <div className="modal__head">
          <strong style={{ fontSize: 13 }}>{title}</strong>
        </div>

        <div className="modal__body">
          <p style={{ margin: '0 0 14px', fontSize: 12.5, lineHeight: 1.7 }}>
            即将删除「<b>{name}</b>」。
            {!empty && (
              <>
                <br />
                <span className="muted">
                  它包含 {groupCount ? `${groupCount} 个分组、` : ''}
                  {ruleCount} 条规则。
                </span>
              </>
            )}
          </p>

          {empty ? (
            <div className="faint" style={{ fontSize: 11.5 }}>
              里面是空的，删除不会影响任何规则。
            </div>
          ) : (
            <div className="choice">
              <label className={`choice__item${mode === 'detach' ? ' choice__item--on' : ''}`}>
                <input
                  type="radio"
                  name="delete-mode"
                  checked={mode === 'detach'}
                  onChange={() => setMode('detach')}
                />
                <span>
                  <b>保留内容</b>
                  <em>
                    {groupCount ? '分组与规则' : '规则'}移到「{detachLabel}」，之后可继续使用
                  </em>
                </span>
              </label>

              <label className={`choice__item${mode === 'cascade' ? ' choice__item--on' : ''}`}>
                <input
                  type="radio"
                  name="delete-mode"
                  checked={mode === 'cascade'}
                  onChange={() => setMode('cascade')}
                />
                <span>
                  <b className="bad">一并删除</b>
                  <em>
                    连同 {groupCount ? `${groupCount} 个分组和 ` : ''}
                    {ruleCount} 条规则全部删除，<b className="bad">不可恢复</b>
                  </em>
                </span>
              </label>
            </div>
          )}
        </div>

        <div className="modal__foot">
          <button onClick={onCancel}>取消</button>
          <button
            className={mode === 'cascade' && !empty ? 'primary danger-solid' : 'primary'}
            onClick={() => onConfirm(mode)}
          >
            {empty ? '删除' : mode === 'cascade' ? '删除全部' : '删除并保留内容'}
          </button>
        </div>
      </div>
    </>
  );
}


interface ConfirmRulesDeleteProps {
  /** 只传当前确认范围内仍存在的规则，避免弹窗数量与实际删除数量不一致 */
  rules: Array<{ id: string; name: string }>;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

/** 批量删除规则专用确认框：不复用容器删除的「保留内容」策略。 */
export function ConfirmRulesDelete({ rules, onConfirm, onCancel }: ConfirmRulesDeleteProps) {
  const [pending, setPending] = useState(false);
  const preview = rules.slice(0, 5);
  const rest = rules.length - preview.length;

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <div className="modal__backdrop" onClick={() => !pending && onCancel()} />
      <div
        className="modal modal--sm bulk-delete"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-delete-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !pending) onCancel();
        }}
      >
        <div className="modal__head bulk-delete__head">
          <span className="bulk-delete__icon" aria-hidden>
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none">
              <path
                d="M7.5 3.5h5M4 5.5h12m-9 0 .6 10h4.8l.6-10M8.5 8v5m3-5v5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <strong id="bulk-delete-title">删除已选规则</strong>
            <span>共 {rules.length} 条，删除后不可恢复</span>
          </div>
        </div>

        <div className="modal__body">
          <p className="bulk-delete__intro">将永久删除以下规则及其全部变体：</p>
          <div className="bulk-delete__list">
            {preview.map((rule) => (
              <div className="bulk-delete__rule" key={rule.id}>
                <span className="bulk-delete__dot" aria-hidden />
                <span className="truncate" title={rule.name}>{rule.name}</span>
              </div>
            ))}
            {rest > 0 && <div className="bulk-delete__more">另有 {rest} 条已选规则</div>}
          </div>
        </div>

        <div className="modal__foot">
          <button autoFocus disabled={pending} onClick={onCancel}>取消</button>
          <button className="danger-solid" disabled={pending || rules.length === 0} onClick={() => void confirm()}>
            {pending ? '正在删除…' : `删除 ${rules.length} 条规则`}
          </button>
        </div>
      </div>
    </>
  );
}
